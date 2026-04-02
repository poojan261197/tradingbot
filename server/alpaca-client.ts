// ============================================================
// ALPACA API CLIENT
// Real paper trading integration
// ============================================================

import { storage } from "./storage";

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

async function alpacaFetch(url: string, options: RequestInit = {}, userId?: number): Promise<any> {
  let attempt = 0;

  while (true) {
    const resolvedAuthHeaders = await authHeaders(userId);
    const res = await fetch(url, {
      ...options,
      headers: { ...resolvedAuthHeaders, ...((options.headers as Record<string, string>) || {}) },
    });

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
  return alpacaFetch(`${BASE_URL}/account`, {}, userId);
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
  return alpacaFetch(`${BASE_URL}/clock`, {}, userId);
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
  return alpacaFetch(`${BASE_URL}/positions`, {}, userId);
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
  filled_at: string | null;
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

/** Open (working) orders for a symbol — used to clear wash-trade conflicts. */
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
  return alpacaFetch(`${BASE_URL}/orders`, {
    method: "POST",
    body: JSON.stringify(body),
  }, userId);
}

export async function cancelOrder(orderId: string, userId?: number): Promise<void> {
  const headers = await authHeaders(userId);
  await fetch(`${BASE_URL}/orders/${orderId}`, {
    method: "DELETE",
    headers,
  });
}

export async function closePosition(symbol: string, userId?: number): Promise<void> {
  await alpacaFetch(`${BASE_URL}/positions/${encodeURIComponent(symbol)}`, {
    method: "DELETE",
  }, userId);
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
  return alpacaFetch(`${DATA_URL}/stocks/snapshots?symbols=${symbols.join(",")}`, {}, userId);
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

export async function getStockBars(
  symbols: string[],
  timeframe: string = "1Day",
  limit: number = 50,
  userId?: number,
): Promise<Record<string, StockBar[]>> {
  const feed = process.env.ALPACA_STOCK_STREAM_FEED?.trim() || "iex";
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
): Promise<Map<string, StockBar[]>> {
  const feed = process.env.ALPACA_STOCK_STREAM_FEED?.trim() || "iex";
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
    if (pageToken) params.set("page_token", pageToken);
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
