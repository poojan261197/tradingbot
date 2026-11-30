import type { PaperStrategyActivationRow } from "@shared/schema";

/**
 * Immutable runtime specification for the separately validated daily ETF IBS
 * strategy. These are deliberately not configurable through the environment,
 * tuning configuration, API input, or persisted user settings.
 */
export const IBS_DAILY_STRATEGY = "ibs_mean_reversion" as const;
export const IBS_DAILY_SYMBOLS = Object.freeze(["SPY", "QQQ", "IWM"] as const);
export const IBS_DAILY_ENTRY_THRESHOLD = 0.10;
export const IBS_DAILY_EXIT_THRESHOLD = 0.80;
export const IBS_DAILY_EMERGENCY_STOP_PCT = 0.15;
export const IBS_DAILY_MAX_HOLD_TRADING_DAYS = 20;
export const IBS_DAILY_QUANTITY = 1;
export const IBS_DAILY_MAX_OPEN_POSITIONS = 2;
export const IBS_DAILY_TOURNAMENT_RUN_ID = 3;
export const IBS_DAILY_BACKTEST_RUN_ID = 95;
export const IBS_DAILY_WALK_FORWARD_RUN_ID = 96;

export type IbsDailyBar = {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
};

export type IbsActivationAttestation = {
  allowed: boolean;
  reason: string | null;
  activationId: number | null;
};

type IbsActivationSnapshot = {
  strategy?: unknown;
  paperOnly?: unknown;
  universe?: unknown;
  entryThreshold?: unknown;
  exitThreshold?: unknown;
  emergencyStopPct?: unknown;
  maxHoldTradingDays?: unknown;
  initialSizeShares?: unknown;
  maxPositions?: unknown;
};

export function computeIbs(bar: Pick<IbsDailyBar, "h" | "l" | "c">): number | null {
  if (![bar.h, bar.l, bar.c].every(Number.isFinite) || bar.h <= bar.l) return null;
  return (bar.c - bar.l) / (bar.h - bar.l);
}

/** Returns final daily bars only; the in-progress market-session bar is never eligible. */
export function completedDailyBars(
  bars: IbsDailyBar[],
  marketIsOpen: boolean,
  nyCalendarDay: string,
): IbsDailyBar[] {
  return [...bars]
    .filter((bar) => Number.isFinite(new Date(bar.t).getTime()))
    .sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime())
    .filter((bar) => !marketIsOpen || bar.t.slice(0, 10) < nyCalendarDay);
}

export function isIbsDailySymbol(symbol: string): boolean {
  return (IBS_DAILY_SYMBOLS as readonly string[]).includes(symbol.trim().toUpperCase());
}

export function assessIbsEntryEligibility(params: {
  symbol: string;
  ibs: number | null;
  activationId: number | null;
  hasOpenPosition: boolean;
  openIbsPositions: number;
  exitedOnCompletedBar: boolean;
}): { allowed: boolean; reason: string } {
  if (params.activationId == null) return { allowed: false, reason: "A paper activation ID is required." };
  if (!isIbsDailySymbol(params.symbol)) return { allowed: false, reason: "Symbol is outside the immutable IBS ETF universe." };
  if (params.hasOpenPosition) return { allowed: false, reason: "An open position already exists for this symbol." };
  if (params.openIbsPositions >= IBS_DAILY_MAX_OPEN_POSITIONS) return { allowed: false, reason: "The immutable two-position IBS cap is reached." };
  if (params.exitedOnCompletedBar) return { allowed: false, reason: "Same completed bar produced an exit; re-entry is prohibited." };
  if (params.ibs == null) return { allowed: false, reason: "Daily bar high equals low or is invalid; IBS entry skipped." };
  if (!(params.ibs < IBS_DAILY_ENTRY_THRESHOLD)) return { allowed: false, reason: `IBS ${params.ibs.toFixed(4)} is not below ${IBS_DAILY_ENTRY_THRESHOLD}.` };
  return { allowed: true, reason: "Validated IBS entry condition met." };
}

export function isIbsPaperStockOrder(params: {
  symbol: string;
  quantity: number;
  side: "buy" | "sell";
  assetType: "stock" | "option" | "crypto";
  paperMode: boolean;
}): boolean {
  return params.paperMode && params.assetType === "stock" && params.side === "buy" &&
    params.quantity === IBS_DAILY_QUANTITY && isIbsDailySymbol(params.symbol);
}

export function buildIbsActivationSnapshot(): Record<string, unknown> {
  return {
    strategy: IBS_DAILY_STRATEGY,
    universe: [...IBS_DAILY_SYMBOLS],
    entryThreshold: IBS_DAILY_ENTRY_THRESHOLD,
    exitThreshold: IBS_DAILY_EXIT_THRESHOLD,
    emergencyStopPct: IBS_DAILY_EMERGENCY_STOP_PCT,
    maxHoldTradingDays: IBS_DAILY_MAX_HOLD_TRADING_DAYS,
    paperOnly: true,
    initialSizeShares: IBS_DAILY_QUANTITY,
    maxPositions: IBS_DAILY_MAX_OPEN_POSITIONS,
  };
}

export function attestIbsPaperActivation(
  activation: Pick<PaperStrategyActivationRow, "id" | "strategy" | "status" | "configSnapshotJson"> | null | undefined,
): IbsActivationAttestation {
  if (!activation) return { allowed: false, reason: "No IBS paper activation exists.", activationId: null };
  if (activation.status !== "paper_active") {
    return { allowed: false, reason: `IBS activation #${activation.id} is not active.`, activationId: activation.id };
  }
  if (activation.strategy !== IBS_DAILY_STRATEGY) {
    return { allowed: false, reason: "Activation strategy does not match immutable IBS strategy.", activationId: activation.id };
  }

  let snapshot: IbsActivationSnapshot;
  try {
    snapshot = JSON.parse(activation.configSnapshotJson) as IbsActivationSnapshot;
  } catch {
    return { allowed: false, reason: "IBS activation configuration is malformed JSON.", activationId: activation.id };
  }
  const universe = Array.isArray(snapshot.universe) ? snapshot.universe.map(String).sort() : [];
  const expectedUniverse = [...IBS_DAILY_SYMBOLS].sort();
  const exact =
    snapshot.strategy === IBS_DAILY_STRATEGY &&
    snapshot.paperOnly === true &&
    universe.length === expectedUniverse.length &&
    universe.every((symbol, index) => symbol === expectedUniverse[index]) &&
    snapshot.entryThreshold === IBS_DAILY_ENTRY_THRESHOLD &&
    snapshot.exitThreshold === IBS_DAILY_EXIT_THRESHOLD &&
    snapshot.emergencyStopPct === IBS_DAILY_EMERGENCY_STOP_PCT &&
    snapshot.maxHoldTradingDays === IBS_DAILY_MAX_HOLD_TRADING_DAYS &&
    snapshot.initialSizeShares === IBS_DAILY_QUANTITY &&
    snapshot.maxPositions === IBS_DAILY_MAX_OPEN_POSITIONS;
  return exact
    ? { allowed: true, reason: null, activationId: activation.id }
    : { allowed: false, reason: "IBS activation configuration does not exactly attest to immutable validated constants.", activationId: activation.id };
}

export function determineIbsExit(params: {
  entryPrice: number;
  mark: number;
  ibs: number | null;
  completedBarsSinceEntry: number;
}): "emergency_stop" | "ibs_exit" | "time_stop" | null {
  const pnlPct = params.entryPrice > 0 ? (params.mark - params.entryPrice) / params.entryPrice : 0;
  if (pnlPct <= -IBS_DAILY_EMERGENCY_STOP_PCT) return "emergency_stop";
  if (params.ibs != null && params.ibs > IBS_DAILY_EXIT_THRESHOLD) return "ibs_exit";
  if (params.completedBarsSinceEntry >= IBS_DAILY_MAX_HOLD_TRADING_DAYS) return "time_stop";
  return null;
}
