// ============================================================
// ALPACA API CLIENT
// Real paper trading integration
// ============================================================

import { storage } from "./storage";
import {
  recordBrokerOrderTelemetry,
  recordRejectedOrderTelemetry,
} from "./research/order-telemetry";

const BASE_URL = "https://paper-api.alpaca.markets/v2";
/** Override with https://data.sandbox.alpaca.markets if Alpaca directs you to sandbox market data. */
const DATA_API_ROOT = process.env.ALPACA_DATA_API_ROOT?.trim() || "https://data.alpaca.markets";
const DATA_URL = `${DATA_API_ROOT}/v2`;
const CRYPTO_DATA_URL = `${DATA_API_ROOT}/v1beta3/crypto/us`;
/** Option snapshots: GET /v1beta1/options/snapshots and GET /v1beta1/options/snapshots/{underlying} */
const OPTIONS_SNAPSHOTS_URL = `${DATA_API_ROOT}/v1beta1/options/snapshots`;

function optionsFeed(): "opra" | "indicative" {
  const f = process.env.ALPACA_OPTIONS_FEED?.trim().toLowerCase();
  return f === "opra" ? "opra" : "indicative";
}

function appendOptionsFeed(params: URLSearchParams): void {
  params.set("feed", optionsFeed());
}

/** Legacy/global credentials for the singleton runtime while per-user engine isolation is still in progress. */
let legacyCredsCache: { key: string; secret: string } | null = null;
const userCredsCache = new Map<number, { key: string; secret: string }>();

type TimedCacheEntry<T> = {
  expiresAt: number;
  value?: T;
  promise?: Promise<T>;
};

const accountCache = new Map<string, TimedCacheEntry<AlpacaAccount>>();
const clockCache = new Map<string, TimedCacheEntry<MarketClock>>();
const positionsCache = new Map<string, TimedCacheEntry<AlpacaPosition[]>>();
const stockSnapshotsCache = new Map<string, TimedCacheEntry<Record<string, StockSnapshot>>>();

const ACCOUNT_CACHE_TTL_MS = clampInt(process.env.ALPACA_ACCOUNT_CACHE_TTL_MS, 10_000, 0, 60_000);
const CLOCK_CACHE_TTL_MS = clampInt(process.env.ALPACA_CLOCK_CACHE_TTL_MS, 15_000, 0, 60_000);
const POSITIONS_CACHE_TTL_MS = clampInt(process.env.ALPACA_POSITIONS_CACHE_TTL_MS, 5_000, 0, 30_000);
const STOCK_SNAPSHOTS_CACHE_TTL_MS = clampInt(
  process.env.ALPACA_STOCK_SNAPSHOTS_CACHE_TTL_MS,
  15_000,
  0,
  60_000,
);

function userCacheKey(userId?: number): string {
  return userId == null ? "default" : String(userId);
}

async function getCachedValue<T>(
  cache: Map<string, TimedCacheEntry<T>>,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  if (ttlMs <= 0) {
    return loader();
  }

  const now = Date.now();
  const current = cache.get(key);
  if (current?.value !== undefined && current.expiresAt > now) {
    return current.value;
  }
  if (current?.promise) {
    return current.promise;
  }

  const promise = loader()
    .then((value) => {
      cache.set(key, {
        value,
        expiresAt: Date.now() + ttlMs,
      });
      return value;
    })
    .catch((error) => {
      cache.delete(key);
      throw error;
    });

  cache.set(key, {
    expiresAt: now + ttlMs,
    promise,
  });
  return promise;
}

function clearUserRuntimeCaches(userId?: number): void {
  const key = userCacheKey(userId);
  accountCache.delete(key);
  clockCache.delete(key);
  positionsCache.delete(key);
  for (const cacheKey of Array.from(stockSnapshotsCache.keys())) {
    if (cacheKey.startsWith(`${key}:`)) {
      stockSnapshotsCache.delete(cacheKey);
    }
  }
}

export async function refreshAlpacaCredentials(userId?: number): Promise<void> {
  if (userId != null) {
    const user = await storage.getUserById(userId);
    const key = user?.alpacaKeyId?.trim();
    const secret = user?.alpacaSecretKey?.trim();
    if (key && secret) {
      const creds = { key, secret };
      userCredsCache.set(userId, creds);
      // The runtime still has one active market-data websocket layer; keep its legacy auth cache
      // aligned to the currently active engine user until full multi-engine isolation lands.
      legacyCredsCache = creds;
    } else {
      userCredsCache.delete(userId);
      legacyCredsCache = null;
    }
    clearUserRuntimeCaches(userId);
    return;
  }

  const row = await storage.getAlpacaCredentials();
  if (row?.apiKeyId?.trim() && row?.apiSecretKey?.trim()) {
    legacyCredsCache = {
      key: row.apiKeyId.trim(),
      secret: row.apiSecretKey.trim(),
    };
  } else {
    legacyCredsCache = null;
  }
  clearUserRuntimeCaches();
}

function getCreds(): { key: string; secret: string } {
  if (legacyCredsCache) return legacyCredsCache;
  const key = process.env.APCA_API_KEY_ID?.trim();
  const secret = process.env.APCA_API_SECRET_KEY?.trim();
  if (!key || !secret) {
    throw new Error(
      "Alpaca API credentials are not configured. Add them in the Admin tab or set APCA_API_KEY_ID and APCA_API_SECRET_KEY in the environment.",
    );
  }
  return { key, secret };
}

/** Same as REST auth — for WebSocket `auth` messages. */
export function getAlpacaCredentialsOrThrow(): { key: string; secret: string } {
  return getCreds();
}

async function getUserCreds(userId?: number): Promise<{ key: string; secret: string }> {
  if (userId == null) {
    return getCreds();
  }
  const cached = userCredsCache.get(userId);
  if (cached) return cached;

  const user = await storage.getUserById(userId);
  const key = user?.alpacaKeyId?.trim();
  const secret = user?.alpacaSecretKey?.trim();
  if (!key || !secret) {
    throw new Error(
      "Alpaca API credentials are not configured for this user. Add them in the Admin tab.",
    );
  }
  const creds = { key, secret };
  userCredsCache.set(userId, creds);
  return creds;
}

export async function getAlpacaCredentialsForUserOrThrow(
  userId: number,
): Promise<{ key: string; secret: string }> {
  return getUserCreds(userId);
}

async function authHeaders(userId?: number): Promise<Record<string, string>> {
  const { key, secret } = await getUserCreds(userId);
  return {
    "APCA-API-KEY-ID": key,
    "APCA-API-SECRET-KEY": secret,
    "Content-Type": "application/json",
  };
}

const ALPACA_RETRY_MAX_ATTEMPTS = clampInt(process.env.ALPACA_RETRY_MAX_ATTEMPTS, 5, 0, 10);
const ALPACA_RETRY_BASE_MS = clampInt(process.env.ALPACA_RETRY_BASE_MS, 1000, 100, 60_000);
const ALPACA_RETRY_MAX_MS = clampInt(process.env.ALPACA_RETRY_MAX_MS, 10_000, 500, 120_000);

class RateLimiter {
  private queue: Array<() => void> = [];
  private tokens: number;
  private readonly interval: NodeJS.Timeout;

  constructor(private readonly rps: number) {
    this.tokens = rps;
    this.interval = setInterval(() => {
      this.tokens = Math.min(this.rps, this.tokens + this.rps);
      this.drain();
    }, 1000);
    this.interval.unref?.();
  }

  async throttle(): Promise<void> {
    if (this.tokens > 0) {
      this.tokens -= 1;
      return;
    }
    this.interval.ref?.();
    return new Promise((resolve) => {
      this.queue.push(resolve);
    });
  }

  private drain(): void {
    while (this.tokens > 0 && this.queue.length > 0) {
      this.tokens -= 1;
      this.queue.shift()?.();
    }
    if (this.queue.length === 0) {
      this.interval.unref?.();
    }
  }
}

const barFetchLimiter = new RateLimiter(clampInt(process.env.ALPACA_BAR_FETCH_RPS, 2, 1, 100));

async function alpacaFetch(url: string, options: RequestInit = {}, userId?: number): Promise<any> {
  let attempt = 0;

  while (true) {
    const resolvedAuthHeaders = await authHeaders(userId);
    let res: Response;
    try {
      res = await fetch(url, {
        ...options,
        headers: { ...resolvedAuthHeaders, ...((options.headers as Record<string, string>) || {}) },
      });
    } catch (error) {
      const shouldRetry = attempt < ALPACA_RETRY_MAX_ATTEMPTS;
      if (shouldRetry) {
        const retryDelayMs = resolveRetryDelayMs(null, attempt);
        console.warn(
          `[alpaca] transport failure for ${url}. Retry ${attempt + 1}/${ALPACA_RETRY_MAX_ATTEMPTS} in ${retryDelayMs}ms: ${error instanceof Error ? error.message : String(error)}`,
        );
        await sleep(retryDelayMs);
        attempt += 1;
        continue;
      }
      throw error;
    }

    if (res.ok) {
      return res.json();
    }

    const body = await res.text();
    const shouldRetry =
      (res.status === 429 || res.status >= 500) && attempt < ALPACA_RETRY_MAX_ATTEMPTS;

    if (shouldRetry) {
      const retryDelayMs = resolveRetryDelayMs(res.headers.get("retry-after"), attempt);
      console.warn(
        `[alpaca] ${res.status} for ${url}. Retry ${attempt + 1}/${ALPACA_RETRY_MAX_ATTEMPTS} in ${retryDelayMs}ms`,
      );
      await sleep(retryDelayMs);
      attempt += 1;
      continue;
    }

    console.error(`Alpaca API error ${res.status}: ${body}`);
    throw new Error(`Alpaca API error ${res.status}: ${body}`);
  }
}

function resolveRetryDelayMs(retryAfterHeader: string | null, attempt: number): number {
  const retryAfterSeconds = Number(retryAfterHeader ?? "");
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return Math.min(ALPACA_RETRY_MAX_MS, Math.round(retryAfterSeconds * 1000));
  }
  const exponentialBackoff = ALPACA_RETRY_BASE_MS * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(ALPACA_RETRY_MAX_MS, exponentialBackoff + jitter);
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================
// ACCOUNT
// ============================================================
export interface AlpacaAccount {
  id: string;
  status: string;
  cash: string;
  portfolio_value: string;
  buying_power: string;
  equity: string;
  last_equity: string;
  long_market_value: string;
  short_market_value: string;
  options_buying_power: string;
  crypto_status: string;
  options_approved_level: number;
  pattern_day_trader: boolean;
  trading_blocked: boolean;
}

export async function getAccount(userId?: number): Promise<AlpacaAccount> {
  return getCachedValue(
    accountCache,
    userCacheKey(userId),
    ACCOUNT_CACHE_TTL_MS,
    () => alpacaFetch(`${BASE_URL}/account`, {}, userId),
  );
}

// ============================================================
// MARKET CLOCK
// ============================================================
export interface MarketClock {
  is_open: boolean;
  next_open: string;
  next_close: string;
  timestamp: string;
}

export async function getMarketClock(userId?: number): Promise<MarketClock> {
  return getCachedValue(
    clockCache,
    userCacheKey(userId),
    CLOCK_CACHE_TTL_MS,
    () => alpacaFetch(`${BASE_URL}/clock`, {}, userId),
  );
}

export interface EquityCalendarDay {
  date: string;
  open: string;
  close: string;
}

export async function getEquityCalendar(start: string, end: string, userId: number): Promise<EquityCalendarDay[]> {
  const params = new URLSearchParams({ start, end });
  return alpacaFetch(`${BASE_URL}/calendar?${params.toString()}`, {}, userId);
}

// ============================================================
// POSITIONS
// ============================================================
export interface AlpacaPosition {
  asset_id: string;
  symbol: string;
  exchange: string;
  asset_class: string;
  avg_entry_price: string;
  qty: string;
  side: string;
  market_value: string;
  cost_basis: string;
  unrealized_pl: string;
  unrealized_plpc: string;
  current_price: string;
  lastday_price: string;
  change_today: string;
}

export async function getPositions(userId?: number): Promise<AlpacaPosition[]> {
  return getCachedValue(
    positionsCache,
    userCacheKey(userId),
    POSITIONS_CACHE_TTL_MS,
    () => alpacaFetch(`${BASE_URL}/positions`, {}, userId),
  );
}

// ============================================================
// ORDERS
// ============================================================
export interface AlpacaOrder {
  id: string;
  client_order_id: string;
  symbol: string;
  side: string;
  type: string;
  time_in_force: string;
  qty: string;
  filled_qty: string;
  filled_avg_price: string | null;
  status: string;
  created_at: string;
  submitted_at?: string | null;
  accepted_at?: string | null;
  filled_at: string | null;
  canceled_at?: string | null;
  failed_at?: string | null;
  expired_at?: string | null;
  limit_price?: string | null;
  notional?: string | null;
  reject_reason?: string | null;
  cancel_reason?: string | null;
  order_class: string;
  asset_class: string;
}

export async function getOrders(
  status: string = "all",
  limit: number = 20,
  userId?: number,
): Promise<AlpacaOrder[]> {
  return alpacaFetch(`${BASE_URL}/orders?status=${status}&limit=${limit}&direction=desc`, {}, userId);
}

export async function getOrder(orderId: string, userId?: number): Promise<AlpacaOrder> {
  return alpacaFetch(`${BASE_URL}/orders/${encodeURIComponent(orderId)}`, {}, userId);
}

/** Paper-only client identifier lookup. A missing identifier is normal before submission. */
export async function getPaperOrderByClientId(clientOrderId: string, userId: number): Promise<AlpacaOrder | null> {
  const user=await storage.getUserById(userId);
  if(!user?.alpacaPaper)throw new Error("Paper account is required");
  const query=new URLSearchParams({client_order_id:clientOrderId});
  const response=await fetch(`${BASE_URL}/orders:by_client_order_id?${query}`,{headers:await authHeaders(userId),signal:AbortSignal.timeout(15_000)});
  if(response.status===404)return null;
  if(!response.ok)throw new Error("Paper order lookup HTTP "+response.status);
  return response.json();
}

/** Dedicated, idempotent paper benchmark orders; never retry an ambiguous POST blindly. */
export async function submitPaperBenchmarkOrder(params:{
  symbol:"SPY"|"AGG";side:"buy"|"sell";notional?:number;qty?:number;clientOrderId:string;
},userId:number):Promise<AlpacaOrder>{
  const user=await storage.getUserById(userId);
  if(!user?.alpacaPaper)throw new Error("Paper account is required");
  if(!/^pb60-[a-z0-9-]+$/.test(params.clientOrderId)||!["SPY","AGG"].includes(params.symbol))throw new Error("Invalid benchmark order identity");
  if(params.side==="buy"&&(!Number.isFinite(params.notional)||params.notional!<1||params.notional!>500||params.qty!==undefined)
    ||params.side==="sell"&&(!Number.isFinite(params.qty)||params.qty!<=0||params.notional!==undefined))throw new Error("Invalid benchmark order amount");
  const existing=await getPaperOrderByClientId(params.clientOrderId,userId);
  if(existing)return existing;
  const body={symbol:params.symbol,side:params.side,type:"market",time_in_force:"day",extended_hours:false,
    client_order_id:params.clientOrderId,...(params.side==="buy"?{notional:params.notional!.toFixed(2)}:{qty:params.qty!.toFixed(9)})};
  try{
    const response=await fetch(`${BASE_URL}/orders`,{method:"POST",headers:await authHeaders(userId),body:JSON.stringify(body),signal:AbortSignal.timeout(15_000)});
    if(!response.ok)throw new Error("Paper benchmark order HTTP "+response.status);
    const order=await response.json() as AlpacaOrder;
    clearUserRuntimeCaches(userId);
    void recordBrokerOrderTelemetry(storage,userId,order).catch(()=>undefined);
    return order;
  }catch(error){
    const recovered=await getPaperOrderByClientId(params.clientOrderId,userId);
    if(recovered)return recovered;
    throw error;
  }
}

/** Open (working) orders for a symbol — used to clear wash-trade conflicts. */
export interface AlpacaActivityFill {
  id: string;
  activity_type: string;
  order_id?: string | null;
  symbol: string;
  side: "buy" | "sell";
  qty: string;
  price: string;
  transaction_time: string;
}

export async function getFillActivities(params: {
  after: string;
  until: string;
  pageSize?: number;
  pageToken?: string;
  direction?: "asc" | "desc";
}, userId?: number): Promise<AlpacaActivityFill[]> {
  const search = new URLSearchParams({
    after: params.after,
    until: params.until,
    direction: params.direction ?? "asc",
    page_size: String(Math.min(100, Math.max(1, params.pageSize ?? 100))),
  });
  if (params.pageToken) search.set("page_token", params.pageToken);
  const data = await alpacaFetch(
    `${BASE_URL}/account/activities/FILL?${search.toString()}`,
    {},
    userId,
  );
  return Array.isArray(data) ? data : [];
}

export async function getAllFillActivities(params: {
  after: string;
  until: string;
  direction?: "asc" | "desc";
  pageSize?: number;
  maxPages?: number;
}, userId?: number): Promise<AlpacaActivityFill[]> {
  const results: AlpacaActivityFill[] = [];
  const maxPages = Math.max(1, params.maxPages ?? 10);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 100));
  let pageToken: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const batch = await getFillActivities({
      after: params.after,
      until: params.until,
      direction: params.direction ?? "asc",
      pageSize,
      pageToken,
    }, userId);
    if (batch.length === 0) break;
    results.push(...batch);
    if (batch.length < pageSize) break;
    pageToken = batch[batch.length - 1]?.id ?? undefined;
    if (!pageToken) break;
  }

  return results;
}

export async function getOpenOrdersForSymbol(
  symbol: string,
  limit = 100,
  userId?: number,
): Promise<AlpacaOrder[]> {
  const data = await alpacaFetch(
    `${BASE_URL}/orders?status=open&symbols=${encodeURIComponent(symbol)}&limit=${limit}&direction=desc`,
    {},
    userId,
  );
  return Array.isArray(data) ? data : [];
}

/**
 * Alpaca rejects a new market/stop if an opposite-side open order exists on the same symbol (wash).
 * Cancel those first, then submit the new order.
 */
export async function cancelOppositeSideOpenOrders(
  symbol: string,
  incomingSide: "buy" | "sell",
  userId?: number,
): Promise<void> {
  const opposite: "buy" | "sell" = incomingSide === "buy" ? "sell" : "buy";
  let orders: AlpacaOrder[];
  try {
    orders = await getOpenOrdersForSymbol(symbol, 100, userId);
  } catch (e) {
    console.warn(`[alpaca] could not list open orders for ${symbol}:`, e);
    return;
  }
  for (const o of orders) {
    if (o.symbol !== symbol || o.side !== opposite) continue;
    try {
      await cancelOrder(o.id, userId);
      console.log(
        `[alpaca] canceled open ${o.side} order ${o.id} on ${symbol} before ${incomingSide}`,
      );
    } catch (e) {
      console.warn(`[alpaca] failed to cancel order ${o.id}:`, e);
    }
  }
}

export async function submitOrder(params: {
  symbol: string;
  qty: number;
  side: "buy" | "sell";
  type: "market" | "limit" | "stop" | "stop_limit";
  time_in_force: "day" | "gtc" | "ioc" | "fok";
  limit_price?: number;
  stop_price?: number;
  position_intent?: "buy_to_open" | "buy_to_close" | "sell_to_open" | "sell_to_close";
}, userId?: number): Promise<AlpacaOrder> {
  const submittedAt = new Date().toISOString();
  const body: Record<string, string | number | boolean> = {
    symbol: params.symbol,
    qty: String(params.qty),
    side: params.side,
    type: params.type,
    time_in_force: params.time_in_force,
  };
  if (params.limit_price !== undefined) body.limit_price = String(params.limit_price);
  if (params.stop_price !== undefined) body.stop_price = String(params.stop_price);
  if (params.position_intent !== undefined) body.position_intent = params.position_intent;
  try {
    const order = await alpacaFetch(`${BASE_URL}/orders`, {
      method: "POST",
      body: JSON.stringify(body),
    }, userId);
    clearUserRuntimeCaches(userId);
    if (userId != null) {
      void recordBrokerOrderTelemetry(storage, userId, order, {
        requestedPrice: params.limit_price ?? undefined,
      }).catch((error) => {
        console.warn(`[telemetry] failed to record submitted order ${order.id}:`, error instanceof Error ? error.message : String(error));
      });
    }
    return order;
  } catch (error) {
    if (userId != null) {
      void recordRejectedOrderTelemetry(storage, userId, {
        symbol: params.symbol,
        side: params.side,
        qty: params.qty,
        type: params.type,
        timeInForce: params.time_in_force,
        requestedPrice: params.limit_price ?? null,
        reason: error instanceof Error ? error.message : String(error),
        raw: { submittedAt, body },
      }).catch((telemetryError) => {
        console.warn("[telemetry] failed to record rejected order:", telemetryError instanceof Error ? telemetryError.message : String(telemetryError));
      });
    }
    throw error;
  }
}

export async function cancelOrder(orderId: string, userId?: number): Promise<void> {
  const headers = await authHeaders(userId);
  await fetch(`${BASE_URL}/orders/${orderId}`, {
    method: "DELETE",
    headers,
  });
  clearUserRuntimeCaches(userId);
}

export async function closePosition(symbol: string, userId?: number): Promise<void> {
  await alpacaFetch(`${BASE_URL}/positions/${encodeURIComponent(symbol)}`, {
    method: "DELETE",
  }, userId);
  clearUserRuntimeCaches(userId);
}

// ============================================================
// MARKET DATA — STOCKS
// ============================================================
export interface StockSnapshot {
  latestTrade: { p: number; s: number; t: string };
  latestQuote: { ap: number; as: number; bp: number; bs: number; t: string };
  minuteBar: { o: number; h: number; l: number; c: number; v: number; t: string };
  dailyBar: { o: number; h: number; l: number; c: number; v: number; t: string };
  prevDailyBar: { o: number; h: number; l: number; c: number; v: number; t: string };
}

export async function getStockSnapshots(
  symbols: string[],
  userId?: number,
): Promise<Record<string, StockSnapshot>> {
  const normalized = Array.from(new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))).sort();
  const cacheKey = `${userCacheKey(userId)}:${normalized.join(",")}`;
  return getCachedValue(
    stockSnapshotsCache,
    cacheKey,
    STOCK_SNAPSHOTS_CACHE_TTL_MS,
    () => alpacaFetch(`${DATA_URL}/stocks/snapshots?symbols=${normalized.join(",")}`, {}, userId),
  );
}

export interface StockBar {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number;
  vw: number;
  t: string;
}

export interface StockBarsRangeOptions {
  feed?: string;
  adjustment?: "raw" | "split" | "dividend" | "all";
  asof?: string;
}

export async function getStockBars(
  symbols: string[],
  timeframe: string = "1Day",
  limit: number = 50,
  userId?: number,
): Promise<Record<string, StockBar[]>> {
  const feed = process.env.ALPACA_STOCK_STREAM_FEED?.trim() || "iex";
  await barFetchLimiter.throttle();
  const data = await alpacaFetch(
    `${DATA_URL}/stocks/bars?symbols=${symbols.join(",")}&timeframe=${timeframe}&limit=${limit}&feed=${encodeURIComponent(feed)}`,
    {},
    userId,
  );
  return data.bars || {};
}

export async function getStockBarsRange(
  symbols: string[],
  timeframe: string,
  start: string,
  end: string,
  userId?: number,
  options?: StockBarsRangeOptions,
): Promise<Map<string, StockBar[]>> {
  const feed = options?.feed ?? (process.env.ALPACA_STOCK_STREAM_FEED?.trim() || "iex");
  const merged = new Map<string, StockBar[]>();
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      symbols: symbols.join(","),
      timeframe,
      start,
      end,
      limit: "10000",
      feed,
    });
    if (options?.adjustment) params.set("adjustment", options.adjustment);
    if (options?.asof) params.set("asof", options.asof);
    if (pageToken) params.set("page_token", pageToken);
    await barFetchLimiter.throttle();
    const data = await alpacaFetch(`${DATA_URL}/stocks/bars?${params.toString()}`, {}, userId);
    mergeBarPayload(merged, data.bars || {});
    pageToken = data.next_page_token || undefined;
  } while (pageToken);

  sortBarMapOldestFirst(merged);
  return merged;
}

// ============================================================
// MARKET DATA — CRYPTO
// ============================================================
export interface CryptoSnapshot {
  latestTrade: { p: number; s: number; t: string };
  latestQuote: { ap: number; bp: number; t: string };
  minuteBar: { o: number; h: number; l: number; c: number; v: number; t: string };
  dailyBar: { o: number; h: number; l: number; c: number; v: number; t: string };
}

export async function getCryptoSnapshots(
  symbols: string[],
  userId?: number,
): Promise<Record<string, CryptoSnapshot>> {
  const data = await alpacaFetch(`${CRYPTO_DATA_URL}/snapshots?symbols=${symbols.join(",")}`, {}, userId);
  return data.snapshots || {};
}

export async function getCryptoBars(
  symbols: string[],
  timeframe: string = "1Day",
  limit: number = 50,
  userId?: number,
): Promise<Record<string, StockBar[]>> {
  await barFetchLimiter.throttle();
  const data = await alpacaFetch(
    `${CRYPTO_DATA_URL}/bars?symbols=${symbols.join(",")}&timeframe=${timeframe}&limit=${limit}`,
    {},
    userId,
  );
  return data.bars || {};
}

export async function getCryptoBarsRange(
  symbols: string[],
  timeframe: string,
  start: string,
  end: string,
  userId?: number,
): Promise<Map<string, StockBar[]>> {
  const merged = new Map<string, StockBar[]>();
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      symbols: symbols.join(","),
      timeframe,
      start,
      end,
      limit: "10000",
    });
    if (pageToken) params.set("page_token", pageToken);
    await barFetchLimiter.throttle();
    const data = await alpacaFetch(`${CRYPTO_DATA_URL}/bars?${params.toString()}`, {}, userId);
    mergeBarPayload(merged, data.bars || {});
    pageToken = data.next_page_token || undefined;
  } while (pageToken);

  sortBarMapOldestFirst(merged);
  return merged;
}

function mergeBarPayload(target: Map<string, StockBar[]>, payload: Record<string, StockBar[]>): void {
  for (const [symbol, bars] of Object.entries(payload)) {
    const nextBars = target.get(symbol) ?? [];
    nextBars.push(...bars);
    target.set(symbol, nextBars);
  }
}

function sortBarMapOldestFirst(target: Map<string, StockBar[]>): void {
  target.forEach((bars, symbol) => {
    bars.sort((left, right) => new Date(left.t).getTime() - new Date(right.t).getTime());
    target.set(symbol, bars);
  });
}

// ============================================================
// PORTFOLIO HISTORY
// ============================================================
export interface PortfolioHistory {
  timestamp: number[];
  equity: number[];
  profit_loss: number[];
  profit_loss_pct: number[];
  base_value: number;
  timeframe: string;
}

export async function getPortfolioHistory(
  period: string = "1D",
  timeframe: string = "5Min",
  userId?: number,
): Promise<PortfolioHistory> {
  return alpacaFetch(`${BASE_URL}/account/portfolio/history?period=${period}&timeframe=${timeframe}`, {}, userId);
}

// ============================================================
// MARKET DATA — OPTIONS (Alpaca Data API v1beta1)
// ============================================================
export interface OptionSnapshot {
  latestTrade?: { p: number; s: number; t: string; x?: string; c?: string };
  latestQuote?: { ap: number; as: number; bp: number; bs: number; t: string; ax?: string; bx?: string; c?: string };
  greeks?: { delta: number; gamma: number; theta: number; vega: number; rho: number };
  impliedVolatility?: number;
}

export function optionMidPrice(snap: OptionSnapshot | undefined): number | null {
  if (!snap) return null;
  const q = snap.latestQuote;
  if (q && q.bp > 0 && q.ap > 0) return (q.bp + q.ap) / 2;
  const t = snap.latestTrade;
  if (t && t.p > 0) return t.p;
  return null;
}

function isNotFoundError(e: unknown): boolean {
  return e instanceof Error && e.message.includes("404");
}

/** Primary: paginated GET /v1beta1/options/snapshots/{underlying} */
async function fetchOptionChainViaUnderlyingPath(
  underlying: string,
  query: Record<string, string | number | undefined>,
  userId?: number,
): Promise<Record<string, OptionSnapshot>> {
  const merged: Record<string, OptionSnapshot> = {};
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") params.set(k, String(v));
    }
    params.set("limit", "1000");
    appendOptionsFeed(params);
    if (pageToken) params.set("page_token", pageToken);
    const url = `${OPTIONS_SNAPSHOTS_URL}/${encodeURIComponent(underlying)}?${params}`;
    const data = await alpacaFetch(url, {}, userId);
    Object.assign(merged, data.snapshots || {});
    pageToken = data.next_page_token || undefined;
  } while (pageToken);
  return merged;
}

/**
 * Fallback chain: Trading API contract list (same filters) + batched market-data snapshots.
 * Uses GET /v2/options/contracts on paper/live API, then GET /v1beta1/options/snapshots?symbols=...
 */
async function listTradableOptionSymbols(
  underlying: string,
  query: Record<string, string | number | undefined>,
  userId?: number,
): Promise<string[]> {
  const out: string[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams();
    params.set("underlying_symbols", underlying);
    params.set("status", "active");
    params.set("limit", "1000");
    for (const key of [
      "expiration_date",
      "expiration_date_gte",
      "expiration_date_lte",
      "type",
      "strike_price_gte",
      "strike_price_lte",
    ] as const) {
      const v = query[key];
      if (v !== undefined && v !== "") params.set(key, String(v));
    }
    if (pageToken) params.set("page_token", pageToken);
    const data = await alpacaFetch(`${BASE_URL}/options/contracts?${params}`, {}, userId);
    for (const c of data.option_contracts ?? []) {
      if (c.symbol) out.push(c.symbol);
    }
    pageToken = data.next_page_token ?? undefined;
  } while (pageToken);
  return out;
}

/** GET /v1beta1/options/snapshots?symbols= (up to 100 per request, paginated). */
export async function fetchOptionSnapshotsForSymbols(
  symbols: string[],
  userId?: number,
): Promise<Record<string, OptionSnapshot>> {
  const merged: Record<string, OptionSnapshot> = {};
  const uniq = Array.from(new Set(symbols)).filter(Boolean);
  for (let i = 0; i < uniq.length; i += 100) {
    const chunk = uniq.slice(i, i + 100);
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ symbols: chunk.join(",") });
      appendOptionsFeed(params);
      params.set("limit", "1000");
      if (pageToken) params.set("page_token", pageToken);
      const data = await alpacaFetch(`${OPTIONS_SNAPSHOTS_URL}?${params}`, {}, userId);
      Object.assign(merged, data.snapshots || {});
      pageToken = data.next_page_token || undefined;
    } while (pageToken);
  }
  return merged;
}

export async function fetchOptionChain(
  underlying: string,
  query: Record<string, string | number | undefined> = {},
  userId?: number,
): Promise<Record<string, OptionSnapshot>> {
  try {
    return await fetchOptionChainViaUnderlyingPath(underlying, query, userId);
  } catch (e) {
    if (!isNotFoundError(e)) throw e;
    console.warn(
      `[alpaca] option chain ${OPTIONS_SNAPSHOTS_URL}/${encodeURIComponent(underlying)} returned 404 — using /v2/options/contracts + snapshots batch`,
    );
    const syms = await listTradableOptionSymbols(underlying, query, userId);
    if (syms.length === 0) return {};
    return fetchOptionSnapshotsForSymbols(syms, userId);
  }
}

/** Up to 100 OCC symbols per request — batched, with optional pagination per batch. */
export async function getOptionContractSnapshots(
  symbols: string[],
  userId?: number,
): Promise<Record<string, OptionSnapshot>> {
  return fetchOptionSnapshotsForSymbols(symbols, userId);
}
