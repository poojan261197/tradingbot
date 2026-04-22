import type { CanadaPaperTradeRow } from "@shared/schema";
import { storage } from "../storage";
import {
  canadaExchange,
  displayCanadaSymbol,
  getCanadaConfig,
  normalizeCanadaSymbol,
} from "./canada-config";
import {
  buildCanadaStrategySignals,
  type CanadaPriceSnapshot,
  type CanadaStrategySignal,
} from "./canada-indicators";
import {
  getCachedCanadaDailySnapshot,
  getCanadaDailySnapshot,
  isCanadaProviderConfigured,
} from "./canada-market-data";

export interface CanadaMarketRow {
  symbol: string;
  displaySymbol: string;
  providerSymbol: string | null;
  price: number | null;
  changePct: number | null;
  rsi: number | null;
  volume: number | null;
  latestDate: string | null;
  provider: string;
  fromCache: boolean;
  warning: string | null;
}

export interface CanadaPaperSummary {
  enabled: {
    signals: boolean;
    paperTrading: boolean;
    providerConfigured: boolean;
  };
  provider: string;
  watchlist: string[];
  startingCashCad: number;
  cashCad: number;
  openCostCad: number;
  openMarketValueCad: number;
  realizedPnlCad: number;
  unrealizedPnlCad: number;
  equityCad: number;
  totalPnlCad: number;
  openTrades: CanadaPaperTradeRow[];
  recentClosedTrades: CanadaPaperTradeRow[];
  latestSignals: Array<{
    id: number;
    symbol: string;
    strategy: string;
    direction: string;
    strength: number;
    status: string;
    reason: string;
    timestamp: string;
  }>;
  marketRows: CanadaMarketRow[];
  lastRunAt: string | null;
  warnings: string[];
}

export interface CanadaRunResult extends CanadaPaperSummary {
  scanned: number;
  signalsCreated: number;
  openedTrades: number;
  closedTrades: number;
}

const lastRunAtByUser = new Map<number, string>();

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serializeFeatureSnapshot(snapshot: CanadaPriceSnapshot, signal: CanadaStrategySignal): string {
  return JSON.stringify({
    ...signal.featureSnapshot,
    market: "CA",
    currency: "CAD",
    paperOnly: true,
    provider: snapshot.provider,
    providerSymbol: snapshot.providerSymbol,
    latestDate: snapshot.latestDate,
  });
}

function chooseBestSignal(signals: CanadaStrategySignal[]): CanadaStrategySignal {
  return [...signals].sort((a, b) => b.strength - a.strength || a.strategy.localeCompare(b.strategy))[0];
}

function computePaperLedger(
  trades: CanadaPaperTradeRow[],
  startingCashCad: number,
): Pick<
  CanadaPaperSummary,
  "cashCad" | "openCostCad" | "openMarketValueCad" | "realizedPnlCad" | "unrealizedPnlCad" | "equityCad" | "totalPnlCad"
> {
  const openTrades = trades.filter((trade) => trade.status === "open");
  const closedTrades = trades.filter((trade) => trade.status === "closed");
  const openCostCad = openTrades.reduce((sum, trade) => sum + trade.entryPrice * trade.quantity, 0);
  const openMarketValueCad = openTrades.reduce(
    (sum, trade) => sum + (trade.lastPrice ?? trade.entryPrice) * trade.quantity,
    0,
  );
  const realizedPnlCad = closedTrades.reduce((sum, trade) => sum + (trade.pnl ?? 0), 0);
  const unrealizedPnlCad = openMarketValueCad - openCostCad;
  const cashCad = startingCashCad + realizedPnlCad - openCostCad;
  const equityCad = cashCad + openMarketValueCad;
  const totalPnlCad = realizedPnlCad + unrealizedPnlCad;
  return {
    cashCad: round(cashCad),
    openCostCad: round(openCostCad),
    openMarketValueCad: round(openMarketValueCad),
    realizedPnlCad: round(realizedPnlCad),
    unrealizedPnlCad: round(unrealizedPnlCad),
    equityCad: round(equityCad),
    totalPnlCad: round(totalPnlCad),
  };
}

function shouldCloseTrade(
  trade: CanadaPaperTradeRow,
  snapshot: CanadaPriceSnapshot,
  bestSignal: CanadaStrategySignal,
): { close: boolean; reason: string } {
  const config = getCanadaConfig();
  const stop = trade.entryPrice * (1 - config.stopLossPct);
  const take = trade.entryPrice * (1 + config.takeProfitPct);
  if (snapshot.price <= stop) {
    return { close: true, reason: `Canada paper stop loss hit at ${snapshot.price.toFixed(2)} CAD` };
  }
  if (snapshot.price >= take) {
    return { close: true, reason: `Canada paper take profit hit at ${snapshot.price.toFixed(2)} CAD` };
  }
  if (bestSignal.direction === "bearish" && bestSignal.strength >= config.minSignalStrength) {
    return { close: true, reason: `Canada paper opposite signal: ${bestSignal.reason}` };
  }
  const openedMs = new Date(trade.openedAt).getTime();
  const ageDays = Number.isFinite(openedMs) ? (Date.now() - openedMs) / (24 * 60 * 60_000) : 0;
  if (ageDays >= config.maxHoldDays) {
    return { close: true, reason: `Canada paper max hold reached: ${config.maxHoldDays}d` };
  }
  return { close: false, reason: "hold" };
}

async function persistCanadaSignal(params: {
  userId: number;
  snapshot: CanadaPriceSnapshot;
  signal: CanadaStrategySignal;
  status: "candidate" | "filtered" | "executed" | "execution_blocked";
  reason: string;
}): Promise<number> {
  const created = await storage.createSignal({
    symbol: params.signal.symbol,
    baseSymbol: displayCanadaSymbol(params.signal.symbol),
    assetType: "ca_stock",
    strategy: params.signal.strategy,
    direction: params.status === "filtered" ? "neutral" : params.signal.direction,
    strength: params.status === "filtered" ? 0 : params.signal.strength,
    rawDirection: params.signal.direction,
    rawStrength: params.signal.strength,
    status: params.status,
    reason: params.reason,
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    referencePrice: params.snapshot.price,
    featureSnapshotJson: serializeFeatureSnapshot(params.snapshot, params.signal),
    shadowSnapshotJson: null,
    outcomeSummaryJson: null,
    outcomePrimaryLabel: null,
    outcomePrimaryReturnPct: null,
    mfePct: null,
    maePct: null,
    outcomeResolvedAt: null,
    timestamp: new Date().toISOString(),
  }, params.userId);
  return created.id;
}

async function updateOpenTradeMark(
  trade: CanadaPaperTradeRow,
  snapshot: CanadaPriceSnapshot,
): Promise<void> {
  await storage.updateCanadaPaperTrade(
    trade.id,
    {
      lastPrice: snapshot.price,
      updatedAt: new Date().toISOString(),
    },
    trade.userId,
  );
}

function marketRowFromSnapshot(
  symbol: string,
  result: Awaited<ReturnType<typeof getCanadaDailySnapshot>>,
): CanadaMarketRow {
  return {
    symbol,
    displaySymbol: displayCanadaSymbol(symbol),
    providerSymbol: result.snapshot?.providerSymbol ?? null,
    price: result.snapshot?.price ?? null,
    changePct: result.snapshot?.changePct ?? null,
    rsi: result.snapshot?.rsi ?? null,
    volume: result.snapshot?.volume ?? null,
    latestDate: result.snapshot?.latestDate ?? null,
    provider: getCanadaConfig().provider,
    fromCache: result.fromCache,
    warning: result.warning ?? null,
  };
}

export async function runCanadaPaperCycle(
  userId: number,
  params: { forceRefresh?: boolean; source?: string } = {},
): Promise<CanadaRunResult> {
  const config = getCanadaConfig();
  const warnings: string[] = [];
  let scanned = 0;
  let signalsCreated = 0;
  let openedTrades = 0;
  let closedTrades = 0;
  const marketRows: CanadaMarketRow[] = [];

  if (!config.signalsEnabled) {
    return {
      ...(await getCanadaPaperSummary(userId)),
      scanned,
      signalsCreated,
      openedTrades,
      closedTrades,
      warnings: ["CANADA_SIGNALS_ENABLED is false"],
    };
  }

  const symbols = config.watchlist.slice(0, config.maxSymbolsPerRun);
  const allTradesBefore = await storage.getCanadaPaperTrades(userId, { limit: 5000 });
  let ledger = computePaperLedger(allTradesBefore, config.startingCashCad);
  let openTrades = allTradesBefore.filter((trade) => trade.status === "open");

  for (const symbol of symbols) {
    scanned += 1;
    const normalizedSymbol = normalizeCanadaSymbol(symbol);
    const result = await getCanadaDailySnapshot(userId, normalizedSymbol, {
      forceRefresh: params.forceRefresh,
    });
    marketRows.push(marketRowFromSnapshot(normalizedSymbol, result));
    if (result.warning) warnings.push(`${displayCanadaSymbol(normalizedSymbol)}: ${result.warning}`);
    const snapshot = result.snapshot;
    if (!snapshot) {
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    const bestSignal = chooseBestSignal(buildCanadaStrategySignals(snapshot));
    const existingOpen = openTrades.find((trade) => trade.symbol === normalizedSymbol);
    if (existingOpen) {
      await updateOpenTradeMark(existingOpen, snapshot);
      const closeDecision = shouldCloseTrade(existingOpen, snapshot, bestSignal);
      if (closeDecision.close) {
        const pnl = (snapshot.price - existingOpen.entryPrice) * existingOpen.quantity;
        await storage.updateCanadaPaperTrade(
          existingOpen.id,
          {
            exitPrice: snapshot.price,
            lastPrice: snapshot.price,
            pnl: round(pnl),
            status: "closed",
            closedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          userId,
        );
        const signalId = await persistCanadaSignal({
          userId,
          snapshot,
          signal: bestSignal,
          status: "executed",
          reason: `EXECUTED: ${closeDecision.reason}`,
        });
        await storage.updateCanadaPaperTrade(existingOpen.id, { signalId }, userId);
        signalsCreated += 1;
        closedTrades += 1;
        openTrades = openTrades.filter((trade) => trade.id !== existingOpen.id);
      }
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    const passStrength = bestSignal.direction !== "neutral" && bestSignal.strength >= config.minSignalStrength;
    if (!passStrength) {
      await persistCanadaSignal({
        userId,
        snapshot,
        signal: bestSignal,
        status: "filtered",
        reason: `FILTERED: Canada signal below gate (${bestSignal.strength.toFixed(2)} < ${config.minSignalStrength.toFixed(2)}). ${bestSignal.reason}`,
      });
      signalsCreated += 1;
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    if (bestSignal.direction !== "bullish") {
      await persistCanadaSignal({
        userId,
        snapshot,
        signal: bestSignal,
        status: "execution_blocked",
        reason: `EXECUTION BLOCKED: Canada paper lane is long-only. ${bestSignal.reason}`,
      });
      signalsCreated += 1;
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    if (!config.paperTradingEnabled) {
      await persistCanadaSignal({
        userId,
        snapshot,
        signal: bestSignal,
        status: "candidate",
        reason: `Canada candidate only: CANADA_PAPER_TRADING_ENABLED is false. ${bestSignal.reason}`,
      });
      signalsCreated += 1;
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    if (openTrades.length >= config.maxOpenTrades) {
      await persistCanadaSignal({
        userId,
        snapshot,
        signal: bestSignal,
        status: "execution_blocked",
        reason: `EXECUTION BLOCKED: Canada max open trades reached (${openTrades.length}/${config.maxOpenTrades}). ${bestSignal.reason}`,
      });
      signalsCreated += 1;
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    ledger = computePaperLedger(await storage.getCanadaPaperTrades(userId, { limit: 5000 }), config.startingCashCad);
    const budgetCad = Math.max(0, ledger.cashCad * config.tradeRiskFraction);
    const quantity = Math.floor(budgetCad / snapshot.price);
    if (quantity <= 0) {
      await persistCanadaSignal({
        userId,
        snapshot,
        signal: bestSignal,
        status: "execution_blocked",
        reason: `EXECUTION BLOCKED: Canada paper CAD budget too small. ${bestSignal.reason}`,
      });
      signalsCreated += 1;
      if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
      continue;
    }

    const signalId = await persistCanadaSignal({
      userId,
      snapshot,
      signal: bestSignal,
      status: "executed",
      reason: `EXECUTED: Canada paper opened ${quantity} shares. ${bestSignal.reason}`,
    });
    signalsCreated += 1;

    const created = await storage.createCanadaPaperTrade({
      userId,
      symbol: normalizedSymbol,
      providerSymbol: snapshot.providerSymbol,
      provider: snapshot.provider,
      exchange: canadaExchange(normalizedSymbol),
      currency: "CAD",
      side: "buy",
      strategy: bestSignal.strategy,
      quantity,
      entryPrice: snapshot.price,
      exitPrice: null,
      lastPrice: snapshot.price,
      pnl: null,
      status: "open",
      signalId,
      confidence: bestSignal.strength,
      reason: bestSignal.reason,
      featureSnapshotJson: serializeFeatureSnapshot(snapshot, bestSignal),
      openedAt: new Date().toISOString(),
      closedAt: null,
      updatedAt: new Date().toISOString(),
    }, userId);
    openTrades.push(created);
    openedTrades += 1;

    if (config.providerDelayMs > 0) await sleep(config.providerDelayMs);
  }

  lastRunAtByUser.set(userId, new Date().toISOString());
  const summary = await getCanadaPaperSummary(userId, { prefetchedRows: marketRows });
  return {
    ...summary,
    scanned,
    signalsCreated,
    openedTrades,
    closedTrades,
    warnings: Array.from(new Set([...summary.warnings, ...warnings])),
  };
}

export async function getCanadaPaperSummary(
  userId: number,
  params: { prefetchedRows?: CanadaMarketRow[] } = {},
): Promise<CanadaPaperSummary> {
  const config = getCanadaConfig();
  const [trades, latestSignals] = await Promise.all([
    storage.getCanadaPaperTrades(userId, { limit: 500 }),
    storage.getSignals(500, userId),
  ]);
  const ledger = computePaperLedger(trades, config.startingCashCad);
  const marketRows = params.prefetchedRows ?? (await Promise.all(
    config.watchlist.slice(0, config.maxSymbolsPerRun).map(async (symbol) => {
      const normalized = normalizeCanadaSymbol(symbol);
      const result = await getCachedCanadaDailySnapshot(userId, normalized);
      return marketRowFromSnapshot(normalized, result);
    }),
  ));
  const warnings = marketRows.map((row) => row.warning).filter((warning): warning is string => Boolean(warning));

  return {
    enabled: {
      signals: config.signalsEnabled,
      paperTrading: config.paperTradingEnabled,
      providerConfigured: isCanadaProviderConfigured(),
    },
    provider: config.provider,
    watchlist: config.watchlist,
    startingCashCad: config.startingCashCad,
    ...ledger,
    openTrades: trades.filter((trade) => trade.status === "open").slice(0, 100),
    recentClosedTrades: trades.filter((trade) => trade.status === "closed").slice(0, 50),
    latestSignals: latestSignals
      .filter((signal) => signal.assetType === "ca_stock")
      .slice(0, 30)
      .map((signal) => ({
        id: signal.id,
        symbol: signal.symbol,
        strategy: signal.strategy,
        direction: signal.direction,
        strength: signal.strength,
        status: signal.status,
        reason: signal.reason,
        timestamp: signal.timestamp,
      })),
    marketRows,
    lastRunAt: lastRunAtByUser.get(userId) ?? null,
    warnings: Array.from(new Set(warnings)),
  };
}
