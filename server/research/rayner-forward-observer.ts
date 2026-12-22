import { createHash } from "node:crypto";
import type { InsertResearchEvent, ResearchEventRow, ResearchMarketBarRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import {
  buildRaynerIndicatorBars,
  isRaynerEntrySignal,
  raynerExitSignal,
  type RaynerIndicatorBar,
} from "../backtest/rayner-rsi-pullback";
import type { HistoricalBar } from "../backtest/types";

export const RAYNER_FORWARD_CATEGORY = "strategy_forward_observation";
export const RAYNER_FORWARD_VARIANT = Object.freeze({
  name: "rayner_etf3_daily_rsi10_v1",
  symbols: ["SPY", "QQQ", "IWM"] as const,
  rsiPeriod: 10,
  entryRsi: 30,
  exitRsi: 40,
  maxHoldDays: 10,
  slippagePctPerSide: 0.001,
  commissionPerRoundTrip: 1,
  maxOpenPerSymbol: 1,
  signalTiming: "completed_daily_close",
  entryTiming: "next_session_open",
  exitTiming: "next_session_open_after_completed_close_exit_signal",
});

const VARIANT_JSON = JSON.stringify(RAYNER_FORWARD_VARIANT);
export const RAYNER_FORWARD_CONFIG_HASH = createHash("sha256").update(VARIANT_JSON).digest("hex");
export const RAYNER_FORWARD_PROVIDER = `${RAYNER_FORWARD_VARIANT.name}:${RAYNER_FORWARD_CONFIG_HASH.slice(0, 16)}`;

type ObserverStorage = Pick<IStorage, "getResearchMarketBars" | "getResearchEvents" | "upsertResearchEvents">;

type ObservationState =
  | "stale_data"
  | "no_signal"
  | "entry_pending_next_open"
  | "position_open"
  | "exit_pending_next_open"
  | "closed";

export interface RaynerForwardPayload {
  schemaVersion: 1;
  variant: typeof RAYNER_FORWARD_VARIANT.name;
  configHash: string;
  symbol: string;
  signalSession: string;
  state: ObservationState;
  decision: "observe_only";
  brokerOrderAllowed: false;
  signal: {
    entryRuleMatched: boolean;
    entryScheduled: boolean;
    close: number | null;
    rsi10: number | null;
    sma200: number | null;
  };
  entryFill: null | { session: string; rawOpen: number; modeledPrice: number };
  exitSignal: null | { session: string; reason: "rsi_exit" | "max_hold"; heldTradingDays: number };
  exitFill: null | { session: string; rawOpen: number; modeledPrice: number;
    modeledPnlPerShareBeforeCommission: number; modeledRoundTripPnlForOneShareAfterCommission: number };
  data: {
    source: "yahoo";
    adjusted: boolean;
    latestFetchedAt: string | null;
    latestAvailableAt: string | null;
    completedBars: number;
    staleReason: string | null;
  };
  costModel: {
    slippagePctPerSide: number;
    commissionPerRoundTrip: number;
  };
  observedAt: string;
}

export interface RaynerForwardObserverReport {
  generatedAt: string;
  variant: string;
  configHash: string;
  symbols: string[];
  rowsUpserted: number;
  states: Partial<Record<ObservationState, number>>;
  errors: Array<{ symbol: string; message: string }>;
}

function dateOnly(value: string): string { return value.slice(0, 10); }
function addDays(ymd: string, days: number): string {
  const value = new Date(`${ymd}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return dateOnly(value.toISOString());
}
function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
function isFinitePositive(value: number): boolean { return Number.isFinite(value) && value > 0; }

function adjustedRow(row: ResearchMarketBarRow): boolean {
  try { return JSON.parse(row.qualityFlagsJson ?? "{}").adjustment === "all"; }
  catch { return false; }
}

function hasLongDailyGap(rows: ResearchMarketBarRow[], maxCalendarDays = 10): boolean {
  const recent = rows.slice(-220);
  for (let index = 1; index < recent.length; index += 1) {
    const gap = new Date(recent[index]!.timestamp).getTime() - new Date(recent[index - 1]!.timestamp).getTime();
    if (!Number.isFinite(gap) || gap > maxCalendarDays * 86_400_000) return true;
  }
  return false;
}

function toHistoricalBar(row: ResearchMarketBarRow): HistoricalBar {
  return { t: row.timestamp, o: Number(row.open), h: Number(row.high), l: Number(row.low), c: Number(row.close),
    v: Number(row.volume), n: row.tradeCount ?? 0, vw: row.vwap ?? Number(row.close) };
}

function parsePayload(row: ResearchEventRow): RaynerForwardPayload | null {
  try {
    const payload = JSON.parse(row.payloadJson) as RaynerForwardPayload;
    return payload?.schemaVersion === 1 && payload.configHash === RAYNER_FORWARD_CONFIG_HASH ? payload : null;
  } catch { return null; }
}

function eventFromPayload(userId: number, payload: RaynerForwardPayload, fetchedAt: string): InsertResearchEvent {
  return {
    userId,
    category: RAYNER_FORWARD_CATEGORY,
    provider: RAYNER_FORWARD_PROVIDER,
    subjectKey: payload.symbol,
    sourceId: `${RAYNER_FORWARD_CONFIG_HASH}:${payload.symbol}:${payload.signalSession}`,
    eventTime: `${payload.signalSession}T23:59:59.000Z`,
    availableAt: fetchedAt,
    fetchedAt,
    payloadJson: JSON.stringify(payload),
    qualityFlagsJson: JSON.stringify({ adjusted: true, researchOnly: true, noBrokerOrder: true,
      configHash: RAYNER_FORWARD_CONFIG_HASH }),
  };
}

function evolveObservation(payload: RaynerForwardPayload, bars: RaynerIndicatorBar[], observedAt: string): RaynerForwardPayload {
  if (!["entry_pending_next_open", "position_open", "exit_pending_next_open"].includes(payload.state)) return payload;
  const signalIndex = bars.findIndex((bar) => dateOnly(bar.t) === payload.signalSession);
  if (signalIndex < 0) return payload;
  if (!payload.entryFill && !bars[signalIndex + 1]) return payload;
  const next = { ...payload, signal: { ...payload.signal }, data: { ...payload.data }, costModel: { ...payload.costModel },
    entryFill: payload.entryFill ? { ...payload.entryFill } : null,
    exitSignal: payload.exitSignal ? { ...payload.exitSignal } : null,
    exitFill: payload.exitFill ? { ...payload.exitFill } : null, observedAt };

  if (!next.entryFill) {
    const entryBar = bars[signalIndex + 1];
    if (!entryBar || !isFinitePositive(entryBar.o)) return next;
    next.entryFill = { session: dateOnly(entryBar.t), rawOpen: entryBar.o,
      modeledPrice: round(entryBar.o * (1 + RAYNER_FORWARD_VARIANT.slippagePctPerSide)) };
    next.state = "position_open";
  }

  const entryIndex = bars.findIndex((bar) => dateOnly(bar.t) === next.entryFill!.session);
  if (entryIndex < 0) return next;
  let exitSignalIndex = next.exitSignal
    ? bars.findIndex((bar) => dateOnly(bar.t) === next.exitSignal!.session)
    : -1;
  if (!next.exitSignal) {
    for (let index = entryIndex; index < bars.length; index += 1) {
      const reason = raynerExitSignal(bars[index]!, index - entryIndex + 1, RAYNER_FORWARD_VARIANT);
      if (!reason) continue;
      exitSignalIndex = index;
      next.exitSignal = { session: dateOnly(bars[index]!.t), reason, heldTradingDays: index - entryIndex + 1 };
      next.state = "exit_pending_next_open";
      break;
    }
  }
  if (exitSignalIndex < 0) return next;
  const exitBar = bars[exitSignalIndex + 1];
  if (!exitBar || !isFinitePositive(exitBar.o)) return next;
  const modeledExit = round(exitBar.o * (1 - RAYNER_FORWARD_VARIANT.slippagePctPerSide));
  next.exitFill = { session: dateOnly(exitBar.t), rawOpen: exitBar.o, modeledPrice: modeledExit,
    modeledPnlPerShareBeforeCommission: round(modeledExit - next.entryFill.modeledPrice),
    modeledRoundTripPnlForOneShareAfterCommission: round(
      modeledExit - next.entryFill.modeledPrice - RAYNER_FORWARD_VARIANT.commissionPerRoundTrip,
    ) };
  next.state = "closed";
  return next;
}

function freshPayload(params: {
  symbol: string; signalBar: RaynerIndicatorBar | null; rows: ResearchMarketBarRow[]; observedAt: string; staleReason?: string;
  positionAlreadyOpen?: boolean; allowNewEntry?: boolean;
}): RaynerForwardPayload {
  const signalSession = params.signalBar ? dateOnly(params.signalBar.t) : dateOnly(params.observedAt);
  const entryRuleMatched = !!params.signalBar && isRaynerEntrySignal(params.signalBar, RAYNER_FORWARD_VARIANT.entryRsi);
  const staleReason = params.staleReason ?? (entryRuleMatched && !params.positionAlreadyOpen && params.allowNewEntry === false
    ? "signal_observed_after_next_open" : undefined);
  const entryScheduled = entryRuleMatched && !params.positionAlreadyOpen && !staleReason;
  const latestRow = params.rows.at(-1);
  return {
    schemaVersion: 1, variant: RAYNER_FORWARD_VARIANT.name, configHash: RAYNER_FORWARD_CONFIG_HASH,
    symbol: params.symbol, signalSession,
    state: staleReason ? "stale_data" : entryScheduled ? "entry_pending_next_open" : "no_signal",
    decision: "observe_only", brokerOrderAllowed: false,
    signal: { entryRuleMatched, entryScheduled, close: params.signalBar?.c ?? null, rsi10: params.signalBar?.rsi ?? null,
      sma200: params.signalBar?.sma200 ?? null },
    entryFill: null, exitSignal: null, exitFill: null,
    data: { source: "yahoo", adjusted: params.rows.length > 0 && params.rows.every(adjustedRow),
      latestFetchedAt: latestRow?.fetchedAt ?? null, latestAvailableAt: latestRow?.availableAt ?? null,
      completedBars: params.rows.length, staleReason: staleReason ?? null },
    costModel: { slippagePctPerSide: RAYNER_FORWARD_VARIANT.slippagePctPerSide,
      commissionPerRoundTrip: RAYNER_FORWARD_VARIANT.commissionPerRoundTrip },
    observedAt: params.observedAt,
  };
}

export async function runRaynerForwardObserver(
  store: ObserverStorage,
  input: { userId: number; asOfIso?: string; allowNewEntry?: boolean } = { userId: 1 },
): Promise<RaynerForwardObserverReport> {
  const generatedAt = input.asOfIso ?? new Date().toISOString();
  if (!Number.isFinite(new Date(generatedAt).getTime())) throw new Error("asOfIso must be a valid ISO timestamp");
  const asOfDay = dateOnly(generatedAt);
  const startIso = `${addDays(asOfDay, -650)}T00:00:00.000Z`;
  const report: RaynerForwardObserverReport = { generatedAt, variant: RAYNER_FORWARD_VARIANT.name,
    configHash: RAYNER_FORWARD_CONFIG_HASH, symbols: [...RAYNER_FORWARD_VARIANT.symbols], rowsUpserted: 0, states: {}, errors: [] };

  for (const symbol of RAYNER_FORWARD_VARIANT.symbols) {
    try {
      const rows = (await store.getResearchMarketBars(input.userId, { symbol, timeframe: "1Day", source: "yahoo",
        startIso, endIso: generatedAt }))
        .filter((row) => dateOnly(row.timestamp) < asOfDay)
        .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
      const existing = await store.getResearchEvents(input.userId, { category: RAYNER_FORWARD_CATEGORY,
        provider: RAYNER_FORWARD_PROVIDER, subjectKey: symbol, startIso, endIso: generatedAt });
      const validRows = rows.filter((row) => adjustedRow(row) && [row.open, row.high, row.low, row.close]
        .every((value) => isFinitePositive(Number(value))));
      const bars = buildRaynerIndicatorBars(validRows.map(toHistoricalBar));
      const evolved = existing.map(parsePayload).filter((payload): payload is RaynerForwardPayload => !!payload &&
        ["entry_pending_next_open", "position_open", "exit_pending_next_open"].includes(payload.state))
        .map((payload) => evolveObservation(payload, bars, generatedAt));
      const active = evolved.some((payload) => ["entry_pending_next_open", "position_open", "exit_pending_next_open"].includes(payload.state));

      let staleReason: string | undefined;
      const latest = bars.at(-1) ?? null;
      if (rows.length !== validRows.length) staleReason = "unadjusted_or_invalid_daily_rows";
      else if (bars.length < 220) staleReason = "insufficient_adjusted_daily_history";
      else if (hasLongDailyGap(validRows)) staleReason = "daily_history_gap_over_10_days";
      else if (latest && (new Date(`${asOfDay}T00:00:00.000Z`).getTime() - new Date(`${dateOnly(latest.t)}T00:00:00.000Z`).getTime()) > 10 * 86_400_000) {
        staleReason = "latest_completed_bar_older_than_10_days";
      }
      const current = freshPayload({ symbol, signalBar: latest, rows: validRows, observedAt: generatedAt,
        staleReason, positionAlreadyOpen: active, allowNewEntry: input.allowNewEntry });
      const bySession = new Map<string, RaynerForwardPayload>(
        evolved.map((payload) => [payload.signalSession, payload] as const),
      );
      const priorCurrent = existing.map(parsePayload).find(payload => payload?.signalSession === current.signalSession);
      // A repeat run cannot replace a signal already recorded for this session.
      // Stale observations may be upgraded once valid data arrive before the next open.
      if (!bySession.has(current.signalSession) && (!priorCurrent || priorCurrent.state === "stale_data")) {
        bySession.set(current.signalSession, current);
      }
      const events = Array.from(bySession.values()).map((payload) => eventFromPayload(input.userId, payload, generatedAt));
      report.rowsUpserted += await store.upsertResearchEvents(input.userId, events);
      for (const payload of Array.from(bySession.values())) {
        report.states[payload.state] = (report.states[payload.state] ?? 0) + 1;
      }
    } catch (error) {
      report.errors.push({ symbol, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return report;
}
