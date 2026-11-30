import fs from "fs";
import path from "path";
import type { AlpacaPosition } from "../alpaca-client";
import type { IStorage } from "../storage-types";
import { torontoCalendarYmd } from "@shared/toronto-time";

export type PreRestartStatus = "pass" | "warn" | "fail";

export interface NormalizedBrokerPosition {
  symbol: string;
  qty: number;
  side: string;
  assetClass: string;
  marketValue: number;
  currentPrice: number | null;
}

export interface NormalizedDbPosition {
  symbol: string;
  qty: number;
  side: string;
  strategy: string | null;
  tradeIds: number[];
}

export interface PreRestartCheckReport {
  generatedAt: string;
  userId: number;
  status: PreRestartStatus;
  restartRecommendation: string;
  brokerOnlyPositions: NormalizedBrokerPosition[];
  acknowledgedExternalPositions: NormalizedBrokerPosition[];
  dbOnlyPositions: NormalizedDbPosition[];
  matchedPositions: Array<{
    symbol: string;
    brokerQty: number;
    dbQty: number;
  }>;
  ignoredBrokerDustPositions: NormalizedBrokerPosition[];
  sameDayClosedTrades: Array<{
    id: number;
    symbol: string;
    side: string | null;
    strategy: string | null;
    quantity: number;
    status: string;
    timestamp: string;
    closedAt: string | null;
  }>;
  symbolsBlockedFromRecovery: Array<{
    symbol: string;
    reason: string;
    sameDayTradeIds: number[];
  }>;
  recoveryImport: {
    allowSameDaySymbol: boolean;
  };
  circuitBreaker: {
    status: string | null;
    tripReason: string | null;
    tradesBlockedToday: number | null;
    dailyLossPct: number | null;
    updatedAt: string | null;
  };
  latestReconciliation: {
    status: string | null;
    divergenceCount: number | null;
    divergenceDetails: unknown;
    checkedAt: string | null;
  };
  overlappingTickWarnings: {
    count: number;
    logPath: string | null;
    latestLines: string[];
  };
  reasons: string[];
  operatorActions: string[];
}

export interface BuildPreRestartCheckOptions {
  userId?: number;
  now?: Date;
  logPath?: string;
  brokerPositions?: AlpacaPosition[];
  overlappingTickWarningLines?: string[];
  getBrokerPositions?: (userId: number) => Promise<AlpacaPosition[]>;
}

const CRYPTO_DUST_MAX_ABS_QTY = 0.00001;
const CRYPTO_DUST_MAX_ABS_NOTIONAL = 1;
const POSITION_QTY_EPSILON = 0.000001;
const OVERLAPPING_TICK_WARN_THRESHOLD = 3;

function toNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace("/", "");
}

function isCryptoDust(position: NormalizedBrokerPosition): boolean {
  const asset = position.assetClass.toLowerCase();
  if (asset !== "crypto" && !position.symbol.endsWith("USD")) return false;
  return (
    Math.abs(position.qty) <= CRYPTO_DUST_MAX_ABS_QTY ||
    Math.abs(position.marketValue) <= CRYPTO_DUST_MAX_ABS_NOTIONAL
  );
}

function normalizeBrokerPosition(position: AlpacaPosition): NormalizedBrokerPosition {
  return {
    symbol: normalizeSymbol(position.symbol),
    qty: toNumber(position.qty),
    side: position.side ?? "",
    assetClass: position.asset_class ?? "",
    marketValue: toNumber(position.market_value),
    currentPrice: position.current_price == null ? null : toNumber(position.current_price),
  };
}

function normalizeDbPositions(openTrades: Awaited<ReturnType<IStorage["getOpenTrades"]>>): NormalizedDbPosition[] {
  const bySymbol = new Map<string, NormalizedDbPosition>();
  for (const trade of openTrades) {
    const symbol = normalizeSymbol(trade.symbol);
    const existing = bySymbol.get(symbol);
    const qty = toNumber(trade.quantity);
    if (existing) {
      existing.qty += qty;
      existing.tradeIds.push(trade.id);
      if (!existing.strategy && trade.strategy) existing.strategy = trade.strategy;
    } else {
      bySymbol.set(symbol, {
        symbol,
        qty,
        side: trade.side ?? "",
        strategy: trade.strategy ?? null,
        tradeIds: [trade.id],
      });
    }
  }
  return Array.from(bySymbol.values());
}

function parseReconciliationDetails(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function defaultLogPath(now: Date): string {
  const yyyyMmDd = now.toISOString().slice(0, 10);
  return path.join(process.cwd(), "logs", `app-${yyyyMmDd}.log`);
}

function readOverlappingTickWarnings(logPath: string): string[] {
  try {
    if (!fs.existsSync(logPath)) return [];
    const content = fs.readFileSync(logPath, "utf8");
    return content
      .split(/\r?\n/)
      .filter((line) => line.includes("Previous trading tick still running"))
      .slice(-20);
  } catch {
    return [];
  }
}

export async function buildPreRestartCheckReport(
  storage: Pick<
    IStorage,
    | "getOpenTrades"
    | "getTradesForTorontoDay"
    | "getCircuitBreakerState"
    | "getLatestReconciliation"
    | "getActiveExternalBrokerPositions"
  >,
  options: BuildPreRestartCheckOptions = {},
): Promise<PreRestartCheckReport> {
  const userId = options.userId ?? 1;
  const now = options.now ?? new Date();
  const generatedAt = now.toISOString();
  const day = torontoCalendarYmd(now);
  const recoveryAllowSameDay =
    (process.env.RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL ?? "false").toLowerCase() === "true";

  const [
    openTrades,
    todayTrades,
    circuitBreaker,
    latestReconciliation,
    externalPositions,
    brokerPositionsRaw,
  ] = await Promise.all([
    storage.getOpenTrades(userId),
    storage.getTradesForTorontoDay(day, userId),
    storage.getCircuitBreakerState(day, userId),
    storage.getLatestReconciliation(userId),
    storage.getActiveExternalBrokerPositions(userId),
    options.brokerPositions
      ? Promise.resolve(options.brokerPositions)
      : options.getBrokerPositions
        ? options.getBrokerPositions(userId)
        : Promise.resolve([]),
  ]);

  const brokerPositions = brokerPositionsRaw.map(normalizeBrokerPosition);
  const dbPositions = normalizeDbPositions(openTrades);
  const dbBySymbol = new Map(dbPositions.map((position) => [position.symbol, position]));
  const brokerBySymbol = new Map(brokerPositions.map((position) => [position.symbol, position]));

  const brokerOnlyPositions: NormalizedBrokerPosition[] = [];
  const acknowledgedExternalPositions: NormalizedBrokerPosition[] = [];
  const ignoredBrokerDustPositions: NormalizedBrokerPosition[] = [];
  const matchedPositions: PreRestartCheckReport["matchedPositions"] = [];

  for (const brokerPosition of brokerPositions) {
    const isAcknowledgedExternal = externalPositions.some(
      (external) => normalizeSymbol(external.symbol) === brokerPosition.symbol,
    );
    if (isAcknowledgedExternal) {
      acknowledgedExternalPositions.push(brokerPosition);
      continue;
    }
    const dbPosition = dbBySymbol.get(brokerPosition.symbol);
    if (!dbPosition || Math.abs(dbPosition.qty) <= POSITION_QTY_EPSILON) {
      if (isCryptoDust(brokerPosition)) {
        ignoredBrokerDustPositions.push(brokerPosition);
      } else {
        brokerOnlyPositions.push(brokerPosition);
      }
      continue;
    }
    matchedPositions.push({
      symbol: brokerPosition.symbol,
      brokerQty: brokerPosition.qty,
      dbQty: dbPosition.qty,
    });
  }

  const dbOnlyPositions = dbPositions.filter((dbPosition) => {
    const brokerPosition = brokerBySymbol.get(dbPosition.symbol);
    return !brokerPosition || Math.abs(brokerPosition.qty) <= POSITION_QTY_EPSILON;
  });

  const sameDayClosedTrades = todayTrades
    .filter((trade) => trade.status === "closed")
    .map((trade) => ({
      id: trade.id,
      symbol: normalizeSymbol(trade.symbol),
      side: trade.side ?? null,
      strategy: trade.strategy ?? null,
      quantity: toNumber(trade.quantity),
      status: trade.status,
      timestamp: trade.timestamp,
      closedAt: trade.closedAt ?? null,
    }));

  const closedBySymbol = new Map<string, typeof sameDayClosedTrades>();
  for (const trade of sameDayClosedTrades) {
    const list = closedBySymbol.get(trade.symbol) ?? [];
    list.push(trade);
    closedBySymbol.set(trade.symbol, list);
  }

  const symbolsBlockedFromRecovery = brokerOnlyPositions
    .filter((position) => !recoveryAllowSameDay && (closedBySymbol.get(position.symbol)?.length ?? 0) > 0)
    .map((position) => ({
      symbol: position.symbol,
      reason: "Same-day closed bot trade exists and RECOVERY_IMPORT_ALLOW_SAME_DAY_SYMBOL is false.",
      sameDayTradeIds: closedBySymbol.get(position.symbol)?.map((trade) => trade.id) ?? [],
    }));

  const logPath = options.logPath ?? defaultLogPath(now);
  const overlappingTickLines =
    options.overlappingTickWarningLines ?? readOverlappingTickWarnings(logPath);

  const reasons: string[] = [];
  const operatorActions: string[] = [];

  if (brokerOnlyPositions.length > 0) {
    reasons.push(
      `${brokerOnlyPositions.length} material broker-only position(s): ${brokerOnlyPositions
        .map((position) => `${position.symbol} qty ${position.qty}`)
        .join(", ")}`,
    );
    operatorActions.push(
      "Resolve or explicitly accept broker-only positions before restart. Options include reconciling DB state, flattening manually through Alpaca, or restarting with entries disabled and a documented exception.",
    );
  }

  if (dbOnlyPositions.length > 0) {
    reasons.push(
      `${dbOnlyPositions.length} DB-only open position(s): ${dbOnlyPositions
        .map((position) => `${position.symbol} qty ${position.qty}`)
        .join(", ")}`,
    );
    operatorActions.push("Investigate DB-only open trades before restart; broker may no longer hold exposure.");
  }

  if (symbolsBlockedFromRecovery.length > 0) {
    reasons.push(
      `Recovery import is blocked by same-day rules for: ${symbolsBlockedFromRecovery
        .map((entry) => entry.symbol)
        .join(", ")}`,
    );
    operatorActions.push(
      "Decide whether same-day recovery import should remain disabled for this restart, and document the exposure handling decision.",
    );
  }

  if (circuitBreaker && circuitBreaker.status !== "active") {
    reasons.push(`Circuit breaker status is ${circuitBreaker.status}.`);
    operatorActions.push("Review circuit breaker status before restart.");
  }

  if (latestReconciliation && latestReconciliation.status !== "clean") {
    reasons.push(
      `Latest reconciliation is ${latestReconciliation.status} with ${latestReconciliation.divergenceCount} divergence(s).`,
    );
  }

  if (overlappingTickLines.length >= OVERLAPPING_TICK_WARN_THRESHOLD) {
    reasons.push(`${overlappingTickLines.length} recent overlapping tick warning(s) found in logs.`);
    operatorActions.push("Preserve recent logs and expect restart to clear or expose the slow tick path.");
  }

  if (ignoredBrokerDustPositions.length > 0) {
    reasons.push(
      `Ignored dust-sized broker position(s): ${ignoredBrokerDustPositions
        .map((position) => `${position.symbol} qty ${position.qty}`)
        .join(", ")}`,
    );
  }

  let status: PreRestartStatus = "pass";
  if (brokerOnlyPositions.length > 0 || dbOnlyPositions.length > 0) {
    status = "fail";
  } else if (
    symbolsBlockedFromRecovery.length > 0 ||
    (latestReconciliation && latestReconciliation.status !== "clean") ||
    overlappingTickLines.length >= OVERLAPPING_TICK_WARN_THRESHOLD ||
    (circuitBreaker && circuitBreaker.status !== "active")
  ) {
    status = "warn";
  }

  const restartRecommendation =
    status === "pass"
      ? "Clean pre-restart check. Proceed only inside an approved restart window."
      : status === "warn"
        ? "Restart is possible only with operator acknowledgement of warnings."
        : "Do not perform an ordinary restart until blocking reconciliation issues are resolved or explicitly accepted.";

  if (operatorActions.length === 0 && status === "pass") {
    operatorActions.push("Proceed with the controlled restart runbook if the operator approves the restart window.");
  }

  return {
    generatedAt,
    userId,
    status,
    restartRecommendation,
    brokerOnlyPositions,
    acknowledgedExternalPositions,
    dbOnlyPositions,
    matchedPositions,
    ignoredBrokerDustPositions,
    sameDayClosedTrades,
    symbolsBlockedFromRecovery,
    recoveryImport: {
      allowSameDaySymbol: recoveryAllowSameDay,
    },
    circuitBreaker: {
      status: circuitBreaker?.status ?? null,
      tripReason: circuitBreaker?.tripReason ?? null,
      tradesBlockedToday: circuitBreaker?.tradesBlockedToday ?? null,
      dailyLossPct: circuitBreaker?.dailyLossPct ?? null,
      updatedAt: circuitBreaker?.updatedAt ?? null,
    },
    latestReconciliation: {
      status: latestReconciliation?.status ?? null,
      divergenceCount: latestReconciliation?.divergenceCount ?? null,
      divergenceDetails: parseReconciliationDetails(latestReconciliation?.divergenceDetails),
      checkedAt: latestReconciliation?.checkedAt ?? null,
    },
    overlappingTickWarnings: {
      count: overlappingTickLines.length,
      logPath: options.overlappingTickWarningLines ? null : logPath,
      latestLines: overlappingTickLines.slice(-5),
    },
    reasons,
    operatorActions,
  };
}
