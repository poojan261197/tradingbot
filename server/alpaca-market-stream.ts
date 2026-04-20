/**
 * Alpaca real-time market data WebSockets (stocks + crypto).
 * @see https://docs.alpaca.markets/docs/streaming-market-data
 *
 * Constraints we respect:
 * - One connection per stream endpoint (do not open duplicate stock sockets).
 * - Subscribe only to explicit symbols (no `*` wildcards) to avoid symbol-limit (405) issues.
 * - Process messages quickly; slow clients risk 407 disconnect.
 * - RFC 7692 compression: enabled via ws perMessageDeflate.
 */
import WebSocket from "ws";
import { getAlpacaCredentialsOrThrow } from "./alpaca-client";
import { torontoTodayYmd } from "@shared/toronto-time";

export type StreamTick = {
  price?: number;
  bid?: number;
  ask?: number;
  ts: number;
};

const WS_ENABLED = process.env.ALPACA_WS_ENABLED !== "0" && process.env.ALPACA_WS_ENABLED !== "false";

const DATA_STREAM_HOST =
  process.env.ALPACA_DATA_STREAM_USE_SANDBOX === "true"
    ? "wss://stream.data.sandbox.alpaca.markets"
    : "wss://stream.data.alpaca.markets";

/** `iex` is widely available on free/paper; `sip` / `delayed_sip` need matching subscription. */
const STOCK_FEED = process.env.ALPACA_STOCK_STREAM_FEED?.trim() || "iex";
const STOCK_STREAM_INCLUDE_TRADES =
  process.env.ALPACA_STOCK_STREAM_INCLUDE_TRADES === "true" ||
  process.env.ALPACA_STOCK_STREAM_INCLUDE_TRADES === "1";

const stockTicks: Record<string, StreamTick> = {};
const cryptoTicks: Record<string, StreamTick> = {};

let stockWs: WebSocket | null = null;
let cryptoWs: WebSocket | null = null;
let stockSubscribed = false;
let cryptoSubscribed = false;
let stockLastDataAt = 0;
let cryptoLastDataAt = 0;
let stopped = true;

let stockSymbols: string[] = [];
let cryptoSymbols: string[] = [];

const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10_000, 30_000];
let stockReconnectAttempts = 0;
let cryptoReconnectAttempts = 0;
let stockReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let cryptoReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let stockSuspendUntil = 0;
let cryptoSuspendUntil = 0;
let stockSuspendReason: string | null = null;
let cryptoSuspendReason: string | null = null;
let stockDisconnectDay = torontoTodayYmd();
let stockDisconnectsToday = 0;
let stockLastDisconnectAt: string | null = null;

const CONNECTION_LIMIT_COOLDOWN_MS = clampInt(
  process.env.ALPACA_WS_CONNECTION_LIMIT_COOLDOWN_MS,
  5 * 60_000,
  15_000,
  30 * 60_000,
);
const AUTH_TIMEOUT_COOLDOWN_MS = clampInt(
  process.env.ALPACA_WS_AUTH_TIMEOUT_COOLDOWN_MS,
  60_000,
  5_000,
  10 * 60_000,
);

function clearTimer(t: ReturnType<typeof setTimeout> | null) {
  if (t) clearTimeout(t);
}

function resetStockDisconnectWindowIfNeeded(): void {
  const today = torontoTodayYmd();
  if (stockDisconnectDay === today) return;
  stockDisconnectDay = today;
  stockDisconnectsToday = 0;
  stockLastDisconnectAt = null;
}

function recordStockDisconnect(): void {
  resetStockDisconnectWindowIfNeeded();
  stockDisconnectsToday += 1;
  stockLastDisconnectAt = new Date().toISOString();
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseMessages(raw: WebSocket.RawData): unknown[] {
  try {
    const j = JSON.parse(String(raw));
    return Array.isArray(j) ? j : [j];
  } catch {
    return [];
  }
}

function mergeTick(
  bucket: Record<string, StreamTick>,
  sym: string,
  patch: Partial<Pick<StreamTick, "price" | "bid" | "ask">>,
) {
  const prev = bucket[sym];
  bucket[sym] = {
    price: patch.price ?? prev?.price,
    bid: patch.bid ?? prev?.bid,
    ask: patch.ask ?? prev?.ask,
    ts: Date.now(),
  };
}

function pauseStreamReconnect(
  stream: "stocks" | "crypto",
  reason: string,
  cooldownMs: number,
): void {
  const now = Date.now();
  const nextUntil = now + cooldownMs;
  const alreadySuspended = stream === "stocks" ? stockSuspendUntil > now : cryptoSuspendUntil > now;
  const previousReason = stream === "stocks" ? stockSuspendReason : cryptoSuspendReason;

  if (stream === "stocks") {
    stockSubscribed = false;
    stockSuspendUntil = Math.max(stockSuspendUntil, nextUntil);
    stockSuspendReason = reason;
    const ws = stockWs;
    stockWs = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    if (!alreadySuspended || previousReason !== reason) {
      console.warn(
        `[alpaca-ws stocks] ${reason}; pausing reconnect for ${Math.ceil((stockSuspendUntil - now) / 1000)}s and falling back to REST`,
      );
    }
    scheduleStockReconnect();
    return;
  }

  cryptoSubscribed = false;
  cryptoSuspendUntil = Math.max(cryptoSuspendUntil, nextUntil);
  cryptoSuspendReason = reason;
  const ws = cryptoWs;
  cryptoWs = null;
  if (ws) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }
  if (!alreadySuspended || previousReason !== reason) {
    console.warn(
      `[alpaca-ws crypto] ${reason}; pausing reconnect for ${Math.ceil((cryptoSuspendUntil - now) / 1000)}s and falling back to REST`,
    );
  }
  scheduleCryptoReconnect();
}

function handleStreamControlError(
  stream: "stocks" | "crypto",
  message: Record<string, unknown>,
): boolean {
  const code = Number(message.code);
  const rawMsg = String(message.msg ?? "").toLowerCase();

  if (code === 406 || rawMsg.includes("connection limit exceeded")) {
    pauseStreamReconnect(stream, "connection limit exceeded", CONNECTION_LIMIT_COOLDOWN_MS);
    return true;
  }

  if (code === 404 && rawMsg.includes("auth timeout")) {
    pauseStreamReconnect(stream, "auth timeout", AUTH_TIMEOUT_COOLDOWN_MS);
    return true;
  }

  return false;
}

function handleStockMessages(raw: WebSocket.RawData) {
  for (const msg of parseMessages(raw)) {
    if (!msg || typeof msg !== "object") continue;
    const m = msg as Record<string, unknown>;
    const T = m.T as string | undefined;
    if (T === "error") {
      if (handleStreamControlError("stocks", m)) {
        continue;
      }
      console.error("[alpaca-ws stocks]", JSON.stringify(m));
      continue;
    }
    if (T === "success") {
      if (m.msg === "authenticated" && stockWs?.readyState === WebSocket.OPEN && !stockSubscribed) {
        subscribeStocks();
      }
      continue;
    }
    if (T === "subscription") {
      stockLastDataAt = Date.now();
      continue;
    }

    const S = m.S as string | undefined;
    if (!S) continue;

    if (T === "q") {
      stockLastDataAt = Date.now();
      const bp = Number(m.bp);
      const ap = Number(m.ap);
      mergeTick(stockTicks, S, {
        bid: Number.isFinite(bp) ? bp : undefined,
        ask: Number.isFinite(ap) ? ap : undefined,
      });
    } else if (T === "t") {
      stockLastDataAt = Date.now();
      const p = Number(m.p);
      if (Number.isFinite(p) && p > 0) mergeTick(stockTicks, S, { price: p });
    }
  }
}

function handleCryptoMessages(raw: WebSocket.RawData) {
  for (const msg of parseMessages(raw)) {
    if (!msg || typeof msg !== "object") continue;
    const m = msg as Record<string, unknown>;
    const T = m.T as string | undefined;
    if (T === "error") {
      if (handleStreamControlError("crypto", m)) {
        continue;
      }
      console.error("[alpaca-ws crypto]", JSON.stringify(m));
      continue;
    }
    if (T === "success") {
      if (m.msg === "authenticated" && cryptoWs?.readyState === WebSocket.OPEN && !cryptoSubscribed) {
        subscribeCrypto();
      }
      continue;
    }
    if (T === "subscription") {
      cryptoLastDataAt = Date.now();
      continue;
    }

    const S = m.S as string | undefined;
    if (!S) continue;

    if (T === "q") {
      cryptoLastDataAt = Date.now();
      const bp = Number(m.bp);
      const ap = Number(m.ap);
      mergeTick(cryptoTicks, S, {
        bid: Number.isFinite(bp) ? bp : undefined,
        ask: Number.isFinite(ap) ? ap : undefined,
      });
    } else if (T === "t") {
      cryptoLastDataAt = Date.now();
      const p = Number(m.p);
      if (Number.isFinite(p) && p > 0) mergeTick(cryptoTicks, S, { price: p });
    }
  }
}

function subscribeStocks() {
  if (!stockWs || stockWs.readyState !== WebSocket.OPEN || stockSymbols.length === 0) return;
  stockSubscribed = true;
  const payload: Record<string, unknown> = {
    action: "subscribe",
    quotes: stockSymbols,
  };
  if (STOCK_STREAM_INCLUDE_TRADES) {
    payload.trades = stockSymbols;
  }
  stockWs.send(JSON.stringify(payload));
}

function subscribeCrypto() {
  if (!cryptoWs || cryptoWs.readyState !== WebSocket.OPEN || cryptoSymbols.length === 0) return;
  cryptoSubscribed = true;
  cryptoWs.send(
    JSON.stringify({
      action: "subscribe",
      trades: cryptoSymbols,
      quotes: cryptoSymbols,
    }),
  );
}

function scheduleStockReconnect() {
  if (stopped) return;
  clearTimer(stockReconnectTimer);
  const suspendedDelayMs =
    stockSuspendUntil > Date.now() ? Math.max(1000, stockSuspendUntil - Date.now()) : null;
  if (suspendedDelayMs == null && stockReconnectAttempts >= RECONNECT_DELAYS_MS.length) {
    console.warn("[WS] Max reconnect attempts reached - manual restart required");
    return;
  }
  const delayMs = suspendedDelayMs ?? RECONNECT_DELAYS_MS[stockReconnectAttempts];
  if (suspendedDelayMs == null) {
    stockReconnectAttempts += 1;
  }
  stockReconnectTimer = setTimeout(() => {
    stockReconnectTimer = null;
    connectStockSocket();
  }, delayMs);
}

function scheduleCryptoReconnect() {
  if (stopped) return;
  clearTimer(cryptoReconnectTimer);
  const suspendedDelayMs =
    cryptoSuspendUntil > Date.now() ? Math.max(1000, cryptoSuspendUntil - Date.now()) : null;
  if (suspendedDelayMs == null && cryptoReconnectAttempts >= RECONNECT_DELAYS_MS.length) {
    console.warn("[alpaca-ws crypto] Max reconnect attempts reached - manual restart required");
    return;
  }
  const delayMs = suspendedDelayMs ?? RECONNECT_DELAYS_MS[cryptoReconnectAttempts];
  if (suspendedDelayMs == null) {
    cryptoReconnectAttempts += 1;
  }
  cryptoReconnectTimer = setTimeout(() => {
    cryptoReconnectTimer = null;
    connectCryptoSocket();
  }, delayMs);
}

function connectStockSocket() {
  if (stopped || !WS_ENABLED || stockSymbols.length === 0) return;
  if (stockSuspendUntil > Date.now()) {
    scheduleStockReconnect();
    return;
  }
  stockSuspendUntil = 0;
  stockSuspendReason = null;

  try {
    getAlpacaCredentialsOrThrow();
  } catch (e) {
    console.warn("[alpaca-ws stocks] skipped (no credentials):", (e as Error).message);
    return;
  }

  stockSubscribed = false;
  if (stockWs) {
    try {
      stockWs.close();
    } catch {
      /* ignore */
    }
    stockWs = null;
  }

  const url = `${DATA_STREAM_HOST}/v2/${STOCK_FEED}`;
  const ws = new WebSocket(url, { perMessageDeflate: true });
  stockWs = ws;

  ws.on("open", () => {
    stockReconnectAttempts = 0;
    console.log("[WS] Connected - reconnect counter reset");
    try {
      const { key, secret } = getAlpacaCredentialsOrThrow();
      ws.send(JSON.stringify({ action: "auth", key, secret }));
    } catch (e) {
      console.warn("[alpaca-ws stocks] auth failed:", e);
      ws.close();
    }
  });

  ws.on("message", (data) => handleStockMessages(data));

  ws.on("close", (code, reason) => {
    if (stockWs === ws) {
      stockWs = null;
    }
    if (!stopped) {
      recordStockDisconnect();
      console.warn(`[WS] Disconnected code=${code}, attempt=${stockReconnectAttempts + 1}`);
      const cooldownMs =
        stockSuspendUntil > Date.now() ? Math.max(1000, stockSuspendUntil - Date.now()) : 0;
      if (cooldownMs > 0) {
        console.warn(
          `[alpaca-ws stocks] closed code=${code} reason=${reason.toString()} - reconnect paused for ${cooldownMs}ms (${stockSuspendReason ?? "cooldown active"})`,
        );
      } else {
        const delayMs = RECONNECT_DELAYS_MS[stockReconnectAttempts] ?? RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1];
        console.warn(
          `[alpaca-ws stocks] closed code=${code} reason=${reason.toString()} - reconnect in ${delayMs}ms`,
        );
      }
      scheduleStockReconnect();
    }
  });

  ws.on("error", (err) => {
    console.warn("[alpaca-ws stocks] socket error:", err.message);
  });
}

function connectCryptoSocket() {
  if (stopped || !WS_ENABLED || cryptoSymbols.length === 0) return;
  if (cryptoSuspendUntil > Date.now()) {
    scheduleCryptoReconnect();
    return;
  }
  cryptoSuspendUntil = 0;
  cryptoSuspendReason = null;

  try {
    getAlpacaCredentialsOrThrow();
  } catch (e) {
    console.warn("[alpaca-ws crypto] skipped (no credentials):", (e as Error).message);
    return;
  }

  cryptoSubscribed = false;
  if (cryptoWs) {
    try {
      cryptoWs.close();
    } catch {
      /* ignore */
    }
    cryptoWs = null;
  }

  const url = `${DATA_STREAM_HOST}/v1beta3/crypto/us`;
  const ws = new WebSocket(url, { perMessageDeflate: true });
  cryptoWs = ws;

  ws.on("open", () => {
    cryptoReconnectAttempts = 0;
    try {
      const { key, secret } = getAlpacaCredentialsOrThrow();
      ws.send(JSON.stringify({ action: "auth", key, secret }));
    } catch (e) {
      console.warn("[alpaca-ws crypto] auth failed:", e);
      ws.close();
    }
  });

  ws.on("message", (data) => handleCryptoMessages(data));

  ws.on("close", (code, reason) => {
    if (cryptoWs === ws) {
      cryptoWs = null;
    }
    if (!stopped) {
      const cooldownMs =
        cryptoSuspendUntil > Date.now() ? Math.max(1000, cryptoSuspendUntil - Date.now()) : 0;
      if (cooldownMs > 0) {
        console.warn(
          `[alpaca-ws crypto] closed code=${code} reason=${reason.toString()} - reconnect paused for ${cooldownMs}ms (${cryptoSuspendReason ?? "cooldown active"})`,
        );
      } else {
        const delayMs = RECONNECT_DELAYS_MS[cryptoReconnectAttempts] ?? RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1];
        console.warn(
          `[alpaca-ws crypto] closed code=${code} reason=${reason.toString()} - reconnect in ${delayMs}ms`,
        );
      }
      scheduleCryptoReconnect();
    }
  });

  ws.on("error", (err) => {
    console.warn("[alpaca-ws crypto] socket error:", err.message);
  });
}

export function startMarketDataStreams(symbols: { stocks: string[]; crypto: string[] }): void {
  if (!WS_ENABLED) {
    console.log("[alpaca-ws] disabled (ALPACA_WS_ENABLED=0)");
    return;
  }
  stopped = false;
  stockSymbols = [...symbols.stocks];
  cryptoSymbols = [...symbols.crypto];
  connectStockSocket();
  connectCryptoSocket();
}

export function stopMarketDataStreams(): void {
  stopped = true;
  clearTimer(stockReconnectTimer);
  clearTimer(cryptoReconnectTimer);
  stockReconnectTimer = null;
  cryptoReconnectTimer = null;
  stockSuspendUntil = 0;
  cryptoSuspendUntil = 0;
  stockSuspendReason = null;
  cryptoSuspendReason = null;
  stockReconnectAttempts = 0;
  cryptoReconnectAttempts = 0;
  stockSubscribed = false;
  cryptoSubscribed = false;
  if (stockWs) {
    try {
      stockWs.close();
    } catch {
      /* ignore */
    }
    stockWs = null;
  }
  if (cryptoWs) {
    try {
      cryptoWs.close();
    } catch {
      /* ignore */
    }
    cryptoWs = null;
  }
}

export function restartMarketDataStreams(symbols: { stocks: string[]; crypto: string[] }): void {
  stopMarketDataStreams();
  for (const k of Object.keys(stockTicks)) delete stockTicks[k];
  for (const k of Object.keys(cryptoTicks)) delete cryptoTicks[k];
  stockLastDataAt = 0;
  cryptoLastDataAt = 0;
  startMarketDataStreams(symbols);
}

export function getStockTicks(): Readonly<Record<string, StreamTick>> {
  return stockTicks;
}

export function getCryptoTicks(): Readonly<Record<string, StreamTick>> {
  return cryptoTicks;
}

export function isStockStreamHealthy(maxAgeMs: number): boolean {
  return (
    !stopped &&
    WS_ENABLED &&
    stockWs?.readyState === WebSocket.OPEN &&
    stockSubscribed &&
    stockLastDataAt > 0 &&
    Date.now() - stockLastDataAt < maxAgeMs
  );
}

export function isCryptoStreamHealthy(maxAgeMs: number): boolean {
  return (
    !stopped &&
    WS_ENABLED &&
    cryptoWs?.readyState === WebSocket.OPEN &&
    cryptoSubscribed &&
    cryptoLastDataAt > 0 &&
    Date.now() - cryptoLastDataAt < maxAgeMs
  );
}

export function getMarketDataStreamHealth(): {
  stockStreamConnected: boolean;
  disconnectsToday: number;
  lastDisconnectAt: string | null;
} {
  resetStockDisconnectWindowIfNeeded();
  return {
    stockStreamConnected:
      !stopped &&
      WS_ENABLED &&
      stockWs?.readyState === WebSocket.OPEN &&
      stockSubscribed,
    disconnectsToday: stockDisconnectsToday,
    lastDisconnectAt: stockLastDisconnectAt,
  };
}
