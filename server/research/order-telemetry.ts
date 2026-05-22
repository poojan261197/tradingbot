import type { InsertPaperOrderTelemetry, PaperOrderTelemetryRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import { eventContextLabels, getEventWindowFlagsAsOf } from "./event-context";
import { getLatestMacroSnapshotAsOf } from "./macro-backfill";

export interface BrokerOrderLike {
  id?: string | null;
  client_order_id?: string | null;
  symbol: string;
  side: string;
  type?: string | null;
  time_in_force?: string | null;
  qty?: string | number | null;
  filled_qty?: string | number | null;
  limit_price?: string | number | null;
  notional?: string | number | null;
  filled_avg_price?: string | number | null;
  status: string;
  created_at?: string | null;
  submitted_at?: string | null;
  accepted_at?: string | null;
  filled_at?: string | null;
  canceled_at?: string | null;
  failed_at?: string | null;
  expired_at?: string | null;
  rejected_at?: string | null;
  order_class?: string | null;
  asset_class?: string | null;
  reject_reason?: string | null;
  cancel_reason?: string | null;
}

export interface OrderTelemetryMetrics {
  generatedAt: string;
  sampleSize: number;
  filledOrders: number;
  rejectedOrders: number;
  canceledOrders: number;
  partialFillOrders: number;
  fillRate: number;
  rejectRate: number;
  cancelRate: number;
  partialFillRate: number;
  avgSignalToSubmitMs: number | null;
  p95SignalToSubmitMs: number | null;
  avgSubmitToFillMs: number | null;
  p95SubmitToFillMs: number | null;
  avgSlippageBps: number | null;
  p95SlippageBps: number | null;
  bySymbol: Record<string, { sampleSize: number; fillRate: number; rejectRate: number; avgSlippageBps: number | null }>;
  bySide: Record<string, { sampleSize: number; fillRate: number; rejectRate: number; avgSlippageBps: number | null }>;
  byOrderType: Record<string, { sampleSize: number; fillRate: number; rejectRate: number; avgSlippageBps: number | null }>;
  byMacroRegime: Record<string, { sampleSize: number; fillRate: number; rejectRate: number; avgSlippageBps: number | null }>;
  byEventContext: Record<string, { sampleSize: number; fillRate: number; rejectRate: number; avgSlippageBps: number | null }>;
}

export interface OrderTelemetryRebuildReport {
  generatedAt: string;
  fetchedOrders: number;
  upserted: number;
  metrics: OrderTelemetryMetrics;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function toNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function validIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function statusTimestamp(order: BrokerOrderLike): { filledAt: string | null; canceledAt: string | null; rejectedAt: string | null } {
  const status = order.status.toLowerCase();
  return {
    filledAt: validIso(order.filled_at),
    canceledAt: validIso(order.canceled_at ?? (status === "canceled" || status === "expired" ? order.expired_at ?? order.created_at : null)),
    rejectedAt: validIso(order.rejected_at ?? (status === "rejected" ? order.failed_at ?? order.created_at : null)),
  };
}

async function enrichContext(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  symbol: string,
  asOfIso: string | null,
): Promise<{ macroRegime: string | null; eventContextJson: string | null }> {
  if (!asOfIso) return { macroRegime: null, eventContextJson: null };
  const macro = await getLatestMacroSnapshotAsOf(storage, userId, asOfIso);
  const flags = await getEventWindowFlagsAsOf(storage, userId, { symbol, asOfIso });
  return {
    macroRegime: macro?.snapshot.derived.overallMacroRegime ?? "unknown",
    eventContextJson: JSON.stringify(eventContextLabels(flags)),
  };
}

export async function normalizeBrokerOrderTelemetry(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  order: BrokerOrderLike,
  context: Partial<Pick<InsertPaperOrderTelemetry, "signalTimestamp" | "relatedTradeId" | "strategy" | "configJson" | "activationId" | "requestedPrice" | "notionalPrice">> = {},
): Promise<Omit<InsertPaperOrderTelemetry, "userId">> {
  const now = new Date().toISOString();
  const submittedAt = validIso(order.submitted_at ?? order.created_at) ?? now;
  const acceptedAt = validIso(order.accepted_at);
  const { filledAt, canceledAt, rejectedAt } = statusTimestamp(order);
  const symbol = order.symbol.trim().toUpperCase();
  const contextAsOf = context.signalTimestamp ?? submittedAt;
  const enriched = await enrichContext(storage, userId, symbol, contextAsOf);
  return {
    brokerOrderId: order.id ?? null,
    clientOrderId: order.client_order_id ?? null,
    signalTimestamp: context.signalTimestamp ?? null,
    submittedAt,
    acceptedAt,
    filledAt,
    canceledAt,
    rejectedAt,
    symbol,
    side: order.side,
    requestedQty: toNumber(order.qty),
    filledQty: toNumber(order.filled_qty),
    requestedPrice: context.requestedPrice ?? toNumber(order.limit_price),
    notionalPrice: context.notionalPrice ?? toNumber(order.notional),
    avgFillPrice: toNumber(order.filled_avg_price),
    orderType: order.type ?? null,
    timeInForce: order.time_in_force ?? null,
    status: order.status,
    rejectionReason: order.reject_reason ?? null,
    cancelReason: order.cancel_reason ?? null,
    relatedTradeId: context.relatedTradeId ?? null,
    strategy: context.strategy ?? null,
    configJson: context.configJson ?? null,
    activationId: context.activationId ?? null,
    macroRegime: enriched.macroRegime,
    eventContextJson: enriched.eventContextJson,
    rawBrokerPayloadJson: JSON.stringify(order),
    createdAt: submittedAt,
    updatedAt: now,
  };
}

export async function recordBrokerOrderTelemetry(
  storage: Pick<IStorage, "getResearchEvents" | "upsertPaperOrderTelemetry">,
  userId: number,
  order: BrokerOrderLike,
  context: Partial<Pick<InsertPaperOrderTelemetry, "signalTimestamp" | "relatedTradeId" | "strategy" | "configJson" | "activationId" | "requestedPrice" | "notionalPrice">> = {},
): Promise<PaperOrderTelemetryRow> {
  const row = await normalizeBrokerOrderTelemetry(storage, userId, order, context);
  return storage.upsertPaperOrderTelemetry(userId, row);
}

export async function recordRejectedOrderTelemetry(
  storage: Pick<IStorage, "getResearchEvents" | "upsertPaperOrderTelemetry">,
  userId: number,
  params: {
    symbol: string;
    side: "buy" | "sell";
    qty: number;
    type: string;
    timeInForce: string;
    requestedPrice?: number | null;
    signalTimestamp?: string | null;
    strategy?: string | null;
    relatedTradeId?: number | null;
    reason: string;
    raw?: unknown;
  },
): Promise<PaperOrderTelemetryRow> {
  const now = new Date().toISOString();
  return recordBrokerOrderTelemetry(storage, userId, {
    symbol: params.symbol,
    side: params.side,
    qty: params.qty,
    filled_qty: 0,
    type: params.type,
    time_in_force: params.timeInForce,
    limit_price: params.requestedPrice ?? null,
    status: "rejected",
    created_at: now,
    rejected_at: now,
    reject_reason: params.reason,
    id: null,
    client_order_id: null,
    filled_avg_price: null,
    raw: params.raw,
  } as BrokerOrderLike, {
    signalTimestamp: params.signalTimestamp ?? null,
    strategy: params.strategy ?? null,
    relatedTradeId: params.relatedTradeId ?? null,
    requestedPrice: params.requestedPrice ?? null,
  });
}

function durationMs(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const left = new Date(start).getTime();
  const right = new Date(end).getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right) || right < left) return null;
  return right - left;
}

export function orderSlippageBps(row: PaperOrderTelemetryRow): number | null {
  const reference = row.requestedPrice ?? row.notionalPrice;
  const fill = row.avgFillPrice;
  if (reference == null || fill == null || reference <= 0 || fill <= 0) return null;
  const side = row.side.toLowerCase();
  const raw = side === "sell" || side === "short"
    ? ((reference - fill) / reference) * 10_000
    : ((fill - reference) / reference) * 10_000;
  return round(raw, 4);
}

function percentile(values: number[], pct: number): number | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * pct) - 1));
  return round(sorted[index]!, 4);
}

function average(values: number[]): number | null {
  const finite = values.filter(Number.isFinite);
  return finite.length ? round(finite.reduce((sum, value) => sum + value, 0) / finite.length, 4) : null;
}

function bucketMetrics(rows: PaperOrderTelemetryRow[]) {
  const slippage = rows.map(orderSlippageBps).filter((value): value is number => value != null);
  return {
    sampleSize: rows.length,
    fillRate: rows.length ? round(rows.filter((row) => row.status === "filled" || (row.filledQty ?? 0) > 0).length / rows.length, 4) : 0,
    rejectRate: rows.length ? round(rows.filter((row) => row.status === "rejected").length / rows.length, 4) : 0,
    avgSlippageBps: average(slippage),
  };
}

function groupBy(rows: PaperOrderTelemetryRow[], keyFn: (row: PaperOrderTelemetryRow) => string): Record<string, ReturnType<typeof bucketMetrics>> {
  const groups = new Map<string, PaperOrderTelemetryRow[]>();
  for (const row of rows) {
    const key = keyFn(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return Object.fromEntries(Array.from(groups.entries()).map(([key, bucket]) => [key, bucketMetrics(bucket)]));
}

function eventLabels(row: PaperOrderTelemetryRow): string[] {
  if (!row.eventContextJson) return ["unknown"];
  try {
    const parsed = JSON.parse(row.eventContextJson) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : ["unknown"];
  } catch {
    return ["unknown"];
  }
}

export function summarizeOrderTelemetry(rows: PaperOrderTelemetryRow[], generatedAt = new Date().toISOString()): OrderTelemetryMetrics {
  const filled = rows.filter((row) => row.status === "filled" || (row.filledQty ?? 0) > 0);
  const rejected = rows.filter((row) => row.status === "rejected");
  const canceled = rows.filter((row) => row.status === "canceled" || row.status === "expired");
  const partial = rows.filter((row) => (row.filledQty ?? 0) > 0 && (row.requestedQty ?? 0) > (row.filledQty ?? 0));
  const signalToSubmit = rows.map((row) => durationMs(row.signalTimestamp, row.submittedAt)).filter((value): value is number => value != null);
  const submitToFill = rows.map((row) => durationMs(row.submittedAt, row.filledAt)).filter((value): value is number => value != null);
  const slippage = rows.map(orderSlippageBps).filter((value): value is number => value != null);
  const eventExpanded = rows.flatMap((row) => eventLabels(row).map((label) => ({ row, label })));
  const byEventContext: Record<string, ReturnType<typeof bucketMetrics>> = {};
  for (const label of Array.from(new Set(eventExpanded.map((entry) => entry.label)))) {
    byEventContext[label] = bucketMetrics(eventExpanded.filter((entry) => entry.label === label).map((entry) => entry.row));
  }
  return {
    generatedAt,
    sampleSize: rows.length,
    filledOrders: filled.length,
    rejectedOrders: rejected.length,
    canceledOrders: canceled.length,
    partialFillOrders: partial.length,
    fillRate: rows.length ? round(filled.length / rows.length, 4) : 0,
    rejectRate: rows.length ? round(rejected.length / rows.length, 4) : 0,
    cancelRate: rows.length ? round(canceled.length / rows.length, 4) : 0,
    partialFillRate: rows.length ? round(partial.length / rows.length, 4) : 0,
    avgSignalToSubmitMs: average(signalToSubmit),
    p95SignalToSubmitMs: percentile(signalToSubmit, 0.95),
    avgSubmitToFillMs: average(submitToFill),
    p95SubmitToFillMs: percentile(submitToFill, 0.95),
    avgSlippageBps: average(slippage),
    p95SlippageBps: percentile(slippage, 0.95),
    bySymbol: groupBy(rows, (row) => row.symbol),
    bySide: groupBy(rows, (row) => row.side),
    byOrderType: groupBy(rows, (row) => row.orderType ?? "unknown"),
    byMacroRegime: groupBy(rows, (row) => row.macroRegime ?? "unknown"),
    byEventContext,
  };
}

export async function rebuildOrderTelemetryFromBroker(
  storage: Pick<IStorage, "getResearchEvents" | "upsertPaperOrderTelemetry" | "listPaperOrderTelemetry">,
  userId: number,
  options: {
    fetchOrders: (status: string, limit: number, userId?: number) => Promise<BrokerOrderLike[]>;
    limit?: number;
    generatedAt?: string;
  },
): Promise<OrderTelemetryRebuildReport> {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const limit = Math.min(500, Math.max(1, options.limit ?? 100));
  const orders = await options.fetchOrders("all", limit, userId);
  let upserted = 0;
  for (const order of orders) {
    await recordBrokerOrderTelemetry(storage, userId, order);
    upserted += 1;
  }
  const rows = await storage.listPaperOrderTelemetry(userId, { limit: 500 });
  return {
    generatedAt,
    fetchedOrders: orders.length,
    upserted,
    metrics: summarizeOrderTelemetry(rows, generatedAt),
  };
}

export async function latestOrderTelemetrySnapshot(
  storage: Pick<IStorage, "listPaperOrderTelemetry">,
  userId: number,
  options: { limit?: number } = {},
): Promise<{ rows: PaperOrderTelemetryRow[]; metrics: OrderTelemetryMetrics }> {
  const rows = await storage.listPaperOrderTelemetry(userId, { limit: options.limit ?? 500 });
  return {
    rows,
    metrics: summarizeOrderTelemetry(rows),
  };
}
