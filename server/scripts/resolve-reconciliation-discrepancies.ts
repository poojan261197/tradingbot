#!/usr/bin/env tsx
/**
 * One-time, evidence-bound reconciliation repair for the current reviewed
 * paper-account mismatch. It never submits, cancels, or changes broker orders.
 * Run without --apply to preview; --apply performs only the exact actions below.
 */
import "dotenv/config";
import { getPositions, type AlpacaPosition } from "../alpaca-client";
import { storage } from "../storage";

const USER_ID = 1;
const EXTERNAL_POSITIONS = [
  { symbol: "GOLD", qty: -20, side: "short", assetClass: "us_equity", reason: "No bot trade history exists for this broker position; classified as unmanaged external exposure." },
  { symbol: "SU", qty: -47, side: "short", assetClass: "us_equity", reason: "Broker position side and quantity conflict with prior bot SU history; classified as unmanaged external exposure." },
] as const;
const STALE_TRADE_IDS = [1607, 1608, 1610] as const;

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace("/", "");
}

function approxEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= 0.000001;
}

function assertExpectedExternalPositions(positions: AlpacaPosition[]): void {
  for (const expected of EXTERNAL_POSITIONS) {
    const actual = positions.find((position) => normalizeSymbol(position.symbol) === expected.symbol);
    if (!actual) throw new Error(`Broker position ${expected.symbol} is no longer present; refusing stale reconciliation plan.`);
    const qty = Number(actual.qty);
    if (!approxEqual(qty, expected.qty) || actual.side !== expected.side || actual.asset_class !== expected.assetClass) {
      throw new Error(`Broker position ${expected.symbol} no longer matches the reviewed quantity/side/asset class; refusing stale reconciliation plan.`);
    }
  }
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const [brokerPositions, openTrades] = await Promise.all([
    getPositions(USER_ID),
    storage.getOpenTrades(USER_ID),
  ]);
  assertExpectedExternalPositions(brokerPositions);

  const staleTrades = STALE_TRADE_IDS.map((id) => openTrades.find((trade) => trade.id === id));
  if (staleTrades.some((trade) => !trade)) {
    throw new Error("One or more reviewed DB-only trades are no longer open; refusing stale reconciliation plan.");
  }
  for (const trade of staleTrades) {
    if (brokerPositions.some((position) => normalizeSymbol(position.symbol) === normalizeSymbol(trade!.symbol))) {
      throw new Error(`Broker now reports ${trade!.symbol}; refusing to reconciliation-close DB trade #${trade!.id}.`);
    }
    if (trade!.pendingCloseOrderId) {
      throw new Error(`Trade #${trade!.id} has a pending close order; refusing to override it.`);
    }
  }

  const summary = {
    externalPositions: EXTERNAL_POSITIONS.map(({ symbol, qty, side }) => ({ symbol, qty, side })),
    reconciliationClosedTrades: staleTrades.map((trade) => ({ id: trade!.id, symbol: trade!.symbol })),
  };
  if (!apply) {
    console.log(JSON.stringify({ dryRun: true, ...summary }, null, 2));
    return;
  }

  const now = new Date().toISOString();
  for (const position of EXTERNAL_POSITIONS) {
    await storage.upsertExternalBrokerPosition(USER_ID, {
      symbol: position.symbol,
      side: position.side,
      quantity: position.qty,
      assetClass: position.assetClass,
      disposition: "unmanaged_external",
      reason: position.reason,
      brokerObservedAt: now,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
    });
  }
  for (const trade of staleTrades) {
    const existing = trade!;
    await storage.updateTrade(existing.id, {
      status: "closed",
      exitPrice: existing.entryPrice,
      pnl: 0,
      closedAt: now,
      pendingCloseOrderId: null,
      pendingCloseSince: null,
      signal: `${existing.signal} [RECONCILIATION CLOSED ${now}: broker position absent; no broker order submitted.]`,
    }, USER_ID);
  }
  await storage.upsertReconciliationStatus(USER_ID, {
    userId: USER_ID,
    checkedAt: now,
    brokerPositionCount: 0,
    dbPositionCount: 0,
    divergenceCount: 0,
    divergenceDetails: JSON.stringify({ action: "reviewed_reconciliation_repair", ...summary }),
    status: "clean",
    resolvedCount: EXTERNAL_POSITIONS.length + staleTrades.length,
    errorMessage: null,
  });
  console.log(JSON.stringify({ applied: true, ...summary }, null, 2));
}

main().catch((error) => {
  console.error("[resolve-reconciliation-discrepancies]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
