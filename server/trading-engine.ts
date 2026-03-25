import { storage } from "./storage";
import type { Trade, InsertTrade, InsertSignal } from "@shared/schema";
import * as alpaca from "./alpaca-client";
import { pickClosestAtmOption } from "./options-picker";

// ============================================================
// CONFIGURATION
// ============================================================
const DEFAULT_WATCHLIST_STOCKS = [
  "AAPL",
  "MSFT",
  "NVDA",
  "AMD",
  "TSLA",
  "AMZN",
  "GOOGL",
  "META",
  "NFLX",
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "SMH",
  "SOXL",
  "PLTR",
  "COIN",
  "MSTR",
  "AVGO",
  "UBER",
];
const DEFAULT_CRYPTO_SYMBOLS = [
  "BTC/USD",
  "ETH/USD",
  "SOL/USD",
  "LTC/USD",
  "BCH/USD",
  "DOGE/USD",
  "LINK/USD",
];

function parseWatchSymbols(
  raw: string | undefined,
  fallback: string[],
  assetClass: "stock" | "crypto",
): string[] {
  const source = raw?.trim() ? raw.split(",") : fallback;
  const normalized = source
    .map((sym) => sym.trim().toUpperCase())
    .map((sym) => {
      if (assetClass === "crypto") {
        const compact = sym.replace(/\s+/g, "");
        if (!compact.includes("/") && compact.endsWith("USD") && compact.length > 3) {
          return `${compact.slice(0, -3)}/USD`;
        }
        return compact;
      }
      return sym.replace(/[^A-Z.]/g, "");
    })
    .filter(Boolean);

  return Array.from(new Set(normalized));
}

const WATCHLIST_STOCKS = parseWatchSymbols(
  process.env.WATCHLIST_STOCKS,
  DEFAULT_WATCHLIST_STOCKS,
  "stock",
);
const CRYPTO_SYMBOLS = parseWatchSymbols(
  process.env.WATCHLIST_CRYPTO || process.env.CRYPTO_SYMBOLS,
  DEFAULT_CRYPTO_SYMBOLS,
  "crypto",
);
const MAX_POSITION_SIZE = 0.05; // 5% of buying power per trade
const STOP_LOSS_PCT = 0.03; // 3% stop loss
const TAKE_PROFIT_PCT = 0.06; // 6% take profit (2:1 reward/risk)
const MAX_OPEN_TRADES = 5; // max positions opened by the bot
const OPTION_MULTIPLIER = 100; // shares per contract
const OPTIONS_TRADING_ENABLED =
  process.env.OPTIONS_TRADING !== "0" && process.env.OPTIONS_TRADING !== "false";
const PREFER_LISTED_OPTIONS =
  process.env.PREFER_LISTED_OPTIONS !== "0" && process.env.PREFER_LISTED_OPTIONS !== "false";
const MAX_OPTION_CONTRACTS = Math.min(
  10,
  Math.max(1, parseInt(process.env.OPTIONS_MAX_CONTRACTS || "5", 10)),
);

/** Flatten US equity/option bot trades before the close; optional full-account flatten via env. */
const EOD_FLATTEN_ENABLED =
  process.env.EOD_FLATTEN !== "0" && process.env.EOD_FLATTEN !== "false";
const EOD_MINUTES_BEFORE_CLOSE = Math.min(
  120,
  Math.max(1, parseInt(process.env.EOD_FLATTEN_MINUTES_BEFORE_CLOSE || "10", 10)),
);

// ============================================================
// REAL MARKET DATA (via Alpaca)
// ============================================================
export interface PriceData {
  symbol: string;
  price: number;
  change: number;
  changePct: number;
  volume: number;
  high: number;
  low: number;
  open: number;
  prevClose: number;
  rsi: number;
  macd: number;
  macdSignal: number;
  sma20: number;
  sma50: number;
  bollingerUpper: number;
  bollingerLower: number;
  atr: number;
  bid: number;
  ask: number;
}

// Cache for price data (refresh every cycle)
let cachedStockData: Record<string, PriceData> = {};
let cachedCryptoData: Record<string, PriceData> = {};
let lastPriceFetch = 0;
const PRICE_CACHE_TTL = 15000; // 15 seconds

// Historical bar cache for indicators
let historicalBars: Record<string, number[]> = {};

// Marks (premium per share) for open option legs — refreshed each engine tick
let cachedOptionMarks: Record<string, number> = {};

async function refreshOpenOptionMarks(): Promise<void> {
  const open = await storage.getOpenTrades();
  const occSyms = open.filter((t) => t.type === "option").map((t) => t.symbol);
  if (occSyms.length === 0) {
    cachedOptionMarks = {};
    return;
  }
  try {
    const snaps = await alpaca.getOptionContractSnapshots(occSyms);
    const next: Record<string, number> = {};
    for (const sym of occSyms) {
      const m = alpaca.optionMidPrice(snaps[sym]);
      if (m != null && m > 0) next[sym] = m;
    }
    cachedOptionMarks = next;
  } catch (e) {
    console.error("[options] contract snapshot refresh failed:", e);
  }
}

function syntheticPriceFromMark(symbol: string, mark: number): PriceData {
  return {
    symbol,
    price: mark,
    change: 0,
    changePct: 0,
    volume: 0,
    high: mark,
    low: mark,
    open: mark,
    prevClose: mark,
    rsi: 50,
    macd: 0,
    macdSignal: 0,
    sma20: mark,
    sma50: mark,
    bollingerUpper: mark,
    bollingerLower: mark,
    atr: 0,
    bid: mark,
    ask: mark,
  };
}

async function fetchAndCachePrices(): Promise<void> {
  const now = Date.now();
  if (now - lastPriceFetch < PRICE_CACHE_TTL) return;
  lastPriceFetch = now;

  try {
    // Fetch stock snapshots
    const stockSnaps = await alpaca.getStockSnapshots(WATCHLIST_STOCKS);
    for (const [sym, snap] of Object.entries(stockSnaps)) {
      const price = snap.latestTrade?.p || snap.dailyBar?.c || 0;
      const prevClose = snap.prevDailyBar?.c || snap.dailyBar?.o || price;
      const change = price - prevClose;
      const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

      // Update historical for indicators
      if (!historicalBars[sym]) historicalBars[sym] = [];
      historicalBars[sym].push(price);
      if (historicalBars[sym].length > 100) historicalBars[sym].shift();

      const hist = historicalBars[sym];
      cachedStockData[sym] = {
        symbol: sym,
        price: round2(price),
        change: round2(change),
        changePct: round2(changePct),
        volume: snap.dailyBar?.v || 0,
        high: snap.dailyBar?.h || price,
        low: snap.dailyBar?.l || price,
        open: snap.dailyBar?.o || price,
        prevClose: round2(prevClose),
        rsi: round2(calculateRSI(hist)),
        macd: round2(calculateMACD(hist).macd),
        macdSignal: round2(calculateMACD(hist).signal),
        sma20: round2(calculateSMA(hist, 20)),
        sma50: round2(calculateSMA(hist, 50)),
        bollingerUpper: round2(calculateBollinger(hist, 20).upper),
        bollingerLower: round2(calculateBollinger(hist, 20).lower),
        atr: round2(calculateATR(hist)),
        bid: snap.latestQuote?.bp || 0,
        ask: snap.latestQuote?.ap || 0,
      };
    }

    // Fetch crypto snapshots
    const cryptoSnaps = await alpaca.getCryptoSnapshots(CRYPTO_SYMBOLS);
    for (const [sym, snap] of Object.entries(cryptoSnaps)) {
      const price = snap.latestTrade?.p || snap.dailyBar?.c || 0;
      const prevClose = snap.dailyBar?.o || price;
      const change = price - prevClose;
      const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

      if (!historicalBars[sym]) historicalBars[sym] = [];
      historicalBars[sym].push(price);
      if (historicalBars[sym].length > 100) historicalBars[sym].shift();

      const hist = historicalBars[sym];
      cachedCryptoData[sym] = {
        symbol: sym,
        price: round2(price),
        change: round2(change),
        changePct: round2(changePct),
        volume: snap.dailyBar?.v || 0,
        high: snap.dailyBar?.h || price,
        low: snap.dailyBar?.l || price,
        open: snap.dailyBar?.o || price,
        prevClose: round2(prevClose),
        rsi: round2(calculateRSI(hist)),
        macd: round2(calculateMACD(hist).macd),
        macdSignal: round2(calculateMACD(hist).signal),
        sma20: round2(calculateSMA(hist, 20)),
        sma50: round2(calculateSMA(hist, 50)),
        bollingerUpper: round2(calculateBollinger(hist, 20).upper),
        bollingerLower: round2(calculateBollinger(hist, 20).lower),
        atr: round2(calculateATR(hist)),
        bid: snap.latestQuote?.bp || 0,
        ask: snap.latestQuote?.ap || 0,
      };
    }
  } catch (err) {
    console.error("Error fetching prices:", err);
  }
}

// Also seed historical bars at startup
async function seedHistoricalBars(): Promise<void> {
  try {
    const bars = await alpaca.getStockBars(WATCHLIST_STOCKS, "1Day", 50);
    for (const [sym, barList] of Object.entries(bars)) {
      historicalBars[sym] = barList.map((b) => b.c);
    }
    const cryptoBars = await alpaca.getCryptoBars(CRYPTO_SYMBOLS, "1Day", 50);
    for (const [sym, barList] of Object.entries(cryptoBars)) {
      historicalBars[sym] = barList.map((b) => b.c);
    }
    console.log("Historical bars seeded for indicators");
  } catch (err) {
    console.error("Error seeding historical bars:", err);
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function normalizeBrokerSymbol(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function findMatchingPosition(
  symbol: string,
  alpacaPositions: alpaca.AlpacaPosition[],
): alpaca.AlpacaPosition | undefined {
  return alpacaPositions.find((p) => {
    if (p.symbol === symbol) return true;
    return normalizeBrokerSymbol(p.symbol) === normalizeBrokerSymbol(symbol);
  });
}

// ============================================================
// TECHNICAL INDICATORS
// ============================================================

function calculateRSI(prices: number[], period = 14): number {
  if (prices.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = prices.length - period; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return 100 - (100 / (1 + avgGain / avgLoss));
}

function calculateSMA(prices: number[], period: number): number {
  if (prices.length < period) return prices[prices.length - 1] || 0;
  const slice = prices.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function calculateMACD(prices: number[]): { macd: number; signal: number } {
  const ema12 = calculateEMA(prices, 12);
  const ema26 = calculateEMA(prices, 26);
  const macd = ema12 - ema26;
  return { macd, signal: macd * 0.8 };
}

function calculateEMA(prices: number[], period: number): number {
  if (prices.length < period) return prices[prices.length - 1] || 0;
  const k = 2 / (period + 1);
  let ema = prices[0];
  for (let i = 1; i < prices.length; i++) {
    ema = prices[i] * k + ema * (1 - k);
  }
  return ema;
}

function calculateBollinger(prices: number[], period: number): { upper: number; lower: number } {
  const sma = calculateSMA(prices, period);
  const slice = prices.slice(-Math.min(period, prices.length));
  const variance = slice.reduce((sum, p) => sum + Math.pow(p - sma, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  return { upper: sma + 2 * std, lower: sma - 2 * std };
}

function calculateATR(prices: number[], period = 14): number {
  if (prices.length < 2) return 0;
  let sum = 0;
  const start = Math.max(1, prices.length - period);
  for (let i = start; i < prices.length; i++) {
    sum += Math.abs(prices[i] - prices[i - 1]);
  }
  return sum / Math.min(period, prices.length - 1);
}

// ============================================================
// STRATEGY ENGINES
// ============================================================

interface StrategySignal {
  symbol: string;
  direction: "bullish" | "bearish" | "neutral";
  strength: number;
  strategy: string;
  reason: string;
}

function momentumStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  if (data.rsi < 30) { score += 0.3; reasons.push(`RSI oversold (${data.rsi})`); }
  else if (data.rsi > 70) { score -= 0.3; reasons.push(`RSI overbought (${data.rsi})`); }

  if (data.macd > data.macdSignal) { score += 0.25; reasons.push("MACD bullish crossover"); }
  else { score -= 0.25; reasons.push("MACD bearish"); }

  if (data.sma20 > data.sma50) { score += 0.2; reasons.push("20-SMA > 50-SMA (uptrend)"); }
  else { score -= 0.2; reasons.push("20-SMA < 50-SMA (downtrend)"); }

  if (data.changePct > 0.5) { score += 0.15; reasons.push(`Strong momentum +${data.changePct}%`); }
  else if (data.changePct < -0.5) { score -= 0.15; reasons.push(`Weak momentum ${data.changePct}%`); }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return { symbol: data.symbol, direction, strength: Math.min(1, Math.abs(score)), strategy: "momentum", reason: reasons.join("; ") };
}

function meanReversionStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  const bbRange = data.bollingerUpper - data.bollingerLower;
  if (bbRange > 0) {
    const bbPosition = (data.price - data.bollingerLower) / bbRange;
    if (bbPosition < 0.1) { score += 0.4; reasons.push(`Near lower Bollinger (${(bbPosition * 100).toFixed(0)}%)`); }
    else if (bbPosition > 0.9) { score -= 0.4; reasons.push(`Near upper Bollinger (${(bbPosition * 100).toFixed(0)}%)`); }
  }

  const distFromSMA = data.sma20 > 0 ? (data.price - data.sma20) / data.sma20 : 0;
  if (distFromSMA < -0.02) { score += 0.3; reasons.push(`Below SMA20 by ${(distFromSMA * 100).toFixed(1)}%`); }
  else if (distFromSMA > 0.02) { score -= 0.3; reasons.push(`Above SMA20 by ${(distFromSMA * 100).toFixed(1)}%`); }

  if (data.rsi < 25) { score += 0.3; reasons.push(`Extreme RSI oversold (${data.rsi})`); }
  else if (data.rsi > 75) { score -= 0.3; reasons.push(`Extreme RSI overbought (${data.rsi})`); }

  const direction = score > 0.2 ? "bullish" : score < -0.2 ? "bearish" : "neutral";
  return { symbol: data.symbol, direction, strength: Math.min(1, Math.abs(score)), strategy: "mean_reversion", reason: reasons.join("; ") };
}

function sentimentStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  if (data.volume > 50000000) {
    if (data.changePct > 0) { score += 0.3; reasons.push("High volume bullish move"); }
    else { score -= 0.3; reasons.push("High volume selloff"); }
  }

  if (data.changePct > 1.5) { score += 0.35; reasons.push(`Strong positive sentiment +${data.changePct}%`); }
  else if (data.changePct < -1.5) { score -= 0.35; reasons.push(`Negative sentiment ${data.changePct}%`); }

  if (data.price > data.sma20 && data.changePct > 0) { score += 0.2; reasons.push("Bullish trend confirmed"); }
  else if (data.price < data.sma20 && data.changePct < 0) { score -= 0.2; reasons.push("Bearish trend confirmed"); }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return { symbol: data.symbol, direction, strength: Math.min(1, Math.abs(score)), strategy: "sentiment", reason: reasons.join("; ") };
}

function optionsStrategy(data: PriceData): StrategySignal {
  let score = 0;
  const reasons: string[] = [];

  const ivProxy = data.price > 0 ? data.atr / data.price : 0;
  if (ivProxy > 0.02) {
    reasons.push(`High IV proxy (ATR/Price: ${(ivProxy * 100).toFixed(2)}%)`);
    if (data.rsi > 60) { score -= 0.3; reasons.push("Sell call premium (high IV + overbought)"); }
    else if (data.rsi < 40) { score += 0.3; reasons.push("Sell put premium (high IV + oversold)"); }
  } else {
    reasons.push(`Low IV proxy (ATR/Price: ${(ivProxy * 100).toFixed(2)}%)`);
    if (data.macd > data.macdSignal) { score += 0.35; reasons.push("Buy calls (low IV + bullish MACD)"); }
    else { score -= 0.35; reasons.push("Buy puts (low IV + bearish MACD)"); }
  }

  const bbWidth = data.price > 0 ? (data.bollingerUpper - data.bollingerLower) / data.price : 0;
  if (bbWidth < 0.03) {
    score += Math.sign(data.changePct) * 0.2;
    reasons.push("Bollinger squeeze (breakout imminent)");
  }

  const direction = score > 0.15 ? "bullish" : score < -0.15 ? "bearish" : "neutral";
  return { symbol: data.symbol, direction, strength: Math.min(1, Math.abs(score)), strategy: "options", reason: reasons.join("; ") };
}

// ============================================================
// REWARD ENGINE (Self-Improving Agent)
// ============================================================

async function calculateReward(trade: Trade): Promise<number> {
  const pnl = trade.pnl || 0;
  const notional =
    trade.type === "option"
      ? trade.entryPrice * OPTION_MULTIPLIER * trade.quantity
      : trade.entryPrice * trade.quantity;
  const pnlPct = notional > 0 ? pnl / notional : 0;

  let reward = 0;
  if (pnl > 0) {
    reward += 1 + Math.min(2, pnlPct * 10);
  } else {
    reward -= 1 + Math.min(2, Math.abs(pnlPct) * 10);
  }

  if (pnl < 0 && Math.abs(pnlPct) < STOP_LOSS_PCT) reward += 0.5;
  if (pnl > 0 && pnlPct >= TAKE_PROFIT_PCT) reward += 1;
  if (trade.confidence > 0.7 && pnl > 0) reward += 0.5;
  if (trade.confidence > 0.7 && pnl < 0) reward -= 1;

  return reward;
}

async function updateStrategyWeights(strategy: string, reward: number) {
  const agentState = await storage.getAgentReward();
  if (!agentState) return;

  const weights = JSON.parse(agentState.strategyWeights);
  const learningRate = 0.05;

  weights[strategy] = Math.max(0.05, Math.min(0.6, weights[strategy] + learningRate * reward));

  const totalWeight = Object.values(weights).reduce((a: number, b: any) => a + Number(b), 0);
  for (const key of Object.keys(weights)) {
    weights[key] = weights[key] / totalWeight;
  }

  await storage.updateAgentReward({
    strategyWeights: JSON.stringify(weights),
    totalReward: agentState.totalReward + reward,
  });
}

// ============================================================
// TRADE EXECUTION (Real Alpaca Orders)
// ============================================================

async function executeTrade(signal: StrategySignal, priceData: PriceData) {
  if (signal.direction === "neutral" || signal.strength < 0.3) return null;

  const agentState = await storage.getAgentReward();
  if (!agentState) return null;

  const weights = JSON.parse(agentState.strategyWeights);
  const strategyWeight = weights[signal.strategy] || 0.25;
  const effectiveConfidence = signal.strength * strategyWeight;
  if (effectiveConfidence < 0.15) return null;

  try {
    const account = await alpaca.getAccount();
    const buyingPower = parseFloat(account.buying_power);
    const maxBudget = buyingPower * MAX_POSITION_SIZE * effectiveConfidence * 2;

    const side = signal.direction === "bullish" ? "buy" : "sell";
    const isCrypto = signal.symbol.includes("/");

    const shouldRouteToListedOptions =
      OPTIONS_TRADING_ENABLED &&
      (signal.strategy === "options" || PREFER_LISTED_OPTIONS) &&
      !isCrypto &&
      WATCHLIST_STOCKS.includes(signal.symbol);

    let orderSymbol = signal.symbol;
    let quantity = Math.max(1, Math.floor(maxBudget / priceData.price));
    let entryUnitPrice = priceData.price;
    let tradeType: "stock" | "crypto" | "option" = isCrypto ? "crypto" : "stock";
    let orderType: "market" | "limit" = "market";
    let limitPrice: number | undefined = undefined;
    let openedListedOption = false;

    if (shouldRouteToListedOptions) {
      const level = parseInt(String(account.options_approved_level ?? "0"), 10);
      if (level < 1) {
        console.warn(
          `[TRADE] options_approved_level=${level}; using stock for ${signal.symbol} (enable options in Alpaca)`,
        );
      } else {
        const right = signal.direction === "bullish" ? "call" : "put";
        const picked = await pickClosestAtmOption(
          signal.symbol,
          priceData.price,
          right,
          maxBudget,
        );
        if (!picked) {
          console.warn(
            `[TRADE] No listed option contract for ${signal.symbol} within ~$${round2(maxBudget)} budget; using stock`,
          );
        } else {
          const costPerContract = picked.premium * OPTION_MULTIPLIER;
          if (costPerContract <= 0 || costPerContract > buyingPower * 0.5) return null;
          const contracts = Math.max(
            1,
            Math.min(MAX_OPTION_CONTRACTS, Math.floor(maxBudget / costPerContract)),
          );
          if (contracts * costPerContract > buyingPower * 0.5) return null;

          orderSymbol = picked.occSymbol;
          quantity = contracts;
          entryUnitPrice = picked.premium;
          tradeType = "option";
          orderType = "limit";
          limitPrice = round2(picked.premium * 1.12);
          openedListedOption = true;
        }
      }
    }

    if (!openedListedOption) {
      quantity = Math.max(1, Math.floor(maxBudget / priceData.price));
      if (quantity * priceData.price > buyingPower * 0.5) return null;
      entryUnitPrice = priceData.price;
      tradeType = isCrypto ? "crypto" : "stock";
      orderType = "market";
      limitPrice = undefined;
    }

    console.log(
      `[TRADE] Submitting ${side} ${quantity} ${orderSymbol} @ ~$${entryUnitPrice} (${signal.strategy}, conf=${effectiveConfidence.toFixed(2)}, type=${tradeType})`,
    );

    await alpaca.cancelOppositeSideOpenOrders(orderSymbol, side as "buy" | "sell");

    const order = await alpaca.submitOrder({
      symbol: orderSymbol,
      qty: quantity,
      side: side as "buy" | "sell",
      type: orderType,
      time_in_force: isCrypto ? "gtc" : "day",
      limit_price: limitPrice,
    });

    const filledQty = parseFloat(order.filled_qty);
    if (!Number.isNaN(filledQty) && filledQty > 0) {
      quantity = filledQty;
    }

    const filledAvgPrice = parseFloat(order.filled_avg_price ?? "");
    if (!Number.isNaN(filledAvgPrice) && filledAvgPrice > 0) {
      entryUnitPrice = filledAvgPrice;
    }

    const trade: InsertTrade = {
      symbol: orderSymbol,
      side,
      type: tradeType,
      strategy: signal.strategy,
      quantity,
      entryPrice: entryUnitPrice,
      exitPrice: null,
      pnl: null,
      status: "open",
      signal: signal.reason,
      confidence: effectiveConfidence,
      timestamp: new Date().toISOString(),
      closedAt: null,
    };

    const created = await storage.createTrade(trade);

    await storage.createSignal({
      symbol: signal.symbol,
      strategy: signal.strategy,
      direction: signal.direction,
      strength: signal.strength,
      reason: `EXECUTED: ${signal.reason} (Order ID: ${order.id}; ${orderSymbol})`,
      timestamp: new Date().toISOString(),
    });

    return created;
  } catch (err) {
    console.error(`[TRADE ERROR] Failed to execute ${signal.symbol}:`, err);
    return null;
  }
}

function resolveMarkForTrade(
  trade: Trade,
  alpacaPositions: alpaca.AlpacaPosition[],
): number | null {
  const pd = getSymbolPrice(trade.symbol);
  if (pd?.price && pd.price > 0) return pd.price;
  const pos = findMatchingPosition(trade.symbol, alpacaPositions);
  if (pos) {
    const cp = parseFloat(pos.current_price);
    if (!Number.isNaN(cp) && cp > 0) return cp;
  }
  return null;
}

async function liquidateBotTrade(
  trade: Trade,
  reason: string,
  alpacaPositions: alpaca.AlpacaPosition[],
  markOverride?: number | null,
): Promise<boolean> {
  try {
    let mark =
      markOverride != null && markOverride > 0
        ? markOverride
        : resolveMarkForTrade(trade, alpacaPositions);
    if (mark == null || mark <= 0) {
      mark = trade.entryPrice;
      console.warn(`[CLOSE] ${trade.symbol} — no mark, using entry for P&L (${reason})`);
    }

    const side = trade.side === "buy" ? "sell" : "buy";
    const isCrypto = trade.symbol.includes("/");
    const matchedPosition = findMatchingPosition(trade.symbol, alpacaPositions);
    const brokerQty = matchedPosition ? Math.abs(parseFloat(matchedPosition.qty)) : NaN;
    const closeQty =
      !Number.isNaN(brokerQty) && brokerQty > 0
        ? Math.min(trade.quantity, brokerQty)
        : trade.quantity;

    if (matchedPosition && closeQty !== trade.quantity) {
      console.log(
        `[CLOSE] Adjusted ${trade.symbol} exit size from ${trade.quantity} to ${closeQty} based on live broker position`,
      );
    }

    console.log(`[CLOSE] ${side} ${closeQty} ${trade.symbol} — ${reason}`);

    await alpaca.cancelOppositeSideOpenOrders(trade.symbol, side as "buy" | "sell");

    await alpaca.submitOrder({
      symbol: trade.symbol,
      qty: closeQty,
      side: side as "buy" | "sell",
      type: "market",
      time_in_force: isCrypto ? "gtc" : "day",
    });

    const pnlPerUnit =
      trade.side === "buy"
        ? mark - trade.entryPrice
        : trade.entryPrice - mark;
    const totalPnl =
      trade.type === "option"
        ? pnlPerUnit * OPTION_MULTIPLIER * closeQty
        : pnlPerUnit * closeQty;

    await storage.updateTrade(trade.id, {
      quantity: closeQty,
      exitPrice: mark,
      pnl: round2(totalPnl),
      status: "closed",
      closedAt: new Date().toISOString(),
    });

    const reward = await calculateReward({
      ...trade,
      pnl: totalPnl,
      exitPrice: mark,
    } as Trade);
    await updateStrategyWeights(trade.strategy, reward);

    const agentState = await storage.getAgentReward();
    if (agentState) {
      const isWin = totalPnl > 0;
      await storage.updateAgentReward({
        wins: agentState.wins + (isWin ? 1 : 0),
        losses: agentState.losses + (isWin ? 0 : 1),
        totalTrades: agentState.totalTrades + 1,
        winRate:
          (agentState.totalTrades + 1) > 0
            ? (agentState.wins + (isWin ? 1 : 0)) / (agentState.totalTrades + 1)
            : 0,
      });
    }
    return true;
  } catch (err) {
    console.error(`[CLOSE ERROR] ${trade.symbol}:`, err);
    return false;
  }
}

async function flattenEndOfDayBotTrades(): Promise<void> {
  const positions = cachedAlpacaPositions;
  for (let i = 0; i < 50; i++) {
    const open = await storage.getOpenTrades();
    const trade = open.find((t) => !t.symbol.includes("/"));
    if (!trade) break;
    const ok = await liquidateBotTrade(trade, "End of day flatten", positions);
    if (!ok) break;
  }
}

async function flattenAllAlpacaEquityPositions(): Promise<void> {
  const positions = [...cachedAlpacaPositions];
  for (const pos of positions) {
    if (pos.asset_class === "crypto") continue;
    const rawQty = parseFloat(pos.qty);
    const qty = Math.abs(rawQty);
    if (qty <= 0) continue;
    const side = pos.side === "long" ? "sell" : "buy";
    try {
      await alpaca.cancelOppositeSideOpenOrders(pos.symbol, side as "buy" | "sell");
      await alpaca.submitOrder({
        symbol: pos.symbol,
        qty,
        side: side as "buy" | "sell",
        type: "market",
        time_in_force: "day",
      });
      console.log(`[EOD] Submitted broker flatten ${side} ${qty} ${pos.symbol}`);
    } catch (e) {
      console.error(`[EOD] Broker flatten failed ${pos.symbol}:`, e);
    }
  }
}

function isPreCloseEodWindow(): boolean {
  if (!EOD_FLATTEN_ENABLED) return false;
  const c = cachedMarketClock;
  if (!c?.is_open || !c.next_close) return false;
  const nextClose = new Date(c.next_close).getTime();
  return Date.now() >= nextClose - EOD_MINUTES_BEFORE_CLOSE * 60_000;
}

let lastFullAlpacaFlattenNyYmd: string | null = null;

function nyCalendarYmd(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

async function endOfDayPass(): Promise<void> {
  if (!EOD_FLATTEN_ENABLED) return;
  const clock = cachedMarketClock;
  if (!clock) return;

  const nextCloseMs = clock.next_close ? new Date(clock.next_close).getTime() : 0;
  const inPreCloseWindow =
    clock.is_open &&
    nextCloseMs > 0 &&
    Date.now() >= nextCloseMs - EOD_MINUTES_BEFORE_CLOSE * 60_000;

  const equityBotOpens = (await storage.getOpenTrades()).filter(
    (t) => !t.symbol.includes("/"),
  );
  const postCloseCleanup = !clock.is_open && equityBotOpens.length > 0;

  if (!inPreCloseWindow && !postCloseCleanup) {
    if (clock.is_open) lastFullAlpacaFlattenNyYmd = null;
    return;
  }

  if (equityBotOpens.length > 0) {
    console.log(
      `[EOD] Flattening bot US stock/option trades (${inPreCloseWindow ? `within ${EOD_MINUTES_BEFORE_CLOSE}m of close` : "post-close cleanup"}), open=${equityBotOpens.length}`,
    );
    await flattenEndOfDayBotTrades();
  }

  if (process.env.EOD_FLATTEN_ALL_ALPACA === "true" && inPreCloseWindow) {
    const ymd = nyCalendarYmd();
    if (ymd !== lastFullAlpacaFlattenNyYmd) {
      lastFullAlpacaFlattenNyYmd = ymd;
      console.log("[EOD] EOD_FLATTEN_ALL_ALPACA=true — one-shot flatten of non-crypto Alpaca positions");
      await flattenAllAlpacaEquityPositions();
    }
  }
}

async function checkAndCloseTrades() {
  const openTrades = await storage.getOpenTrades();
  const positions = cachedAlpacaPositions;

  for (const trade of openTrades) {
    const priceData = getSymbolPrice(trade.symbol);
    if (!priceData) continue;

    const pnlPerUnit = trade.side === "buy"
      ? priceData.price - trade.entryPrice
      : trade.entryPrice - priceData.price;
    const pnlPct = trade.entryPrice > 0 ? pnlPerUnit / trade.entryPrice : 0;

    let shouldClose = false;
    let reason = "";

    if (pnlPct <= -STOP_LOSS_PCT) { shouldClose = true; reason = "Stop loss triggered"; }
    if (pnlPct >= TAKE_PROFIT_PCT) { shouldClose = true; reason = "Take profit hit"; }

    const tradeAge = (Date.now() - new Date(trade.timestamp).getTime()) / 1000;
    if (tradeAge > 1800) { shouldClose = true; reason = "Time-based exit (30min)"; }

    if (shouldClose) {
      await liquidateBotTrade(trade, reason, positions, priceData.price);
    }
  }
}

// ============================================================
// SYNC ALPACA POSITIONS → DASHBOARD
// ============================================================

let cachedAlpacaPositions: alpaca.AlpacaPosition[] = [];
let cachedAlpacaAccount: alpaca.AlpacaAccount | null = null;
let cachedMarketClock: alpaca.MarketClock | null = null;

export async function syncAlpacaState() {
  try {
    [cachedAlpacaPositions, cachedAlpacaAccount, cachedMarketClock] = await Promise.all([
      alpaca.getPositions(),
      alpaca.getAccount(),
      alpaca.getMarketClock(),
    ]);
  } catch (err) {
    console.error("Error syncing Alpaca state:", err);
  }
}

export function getAlpacaPositions() { return cachedAlpacaPositions; }
export function getAlpacaAccount() { return cachedAlpacaAccount; }
export function getAlpacaClock() { return cachedMarketClock; }

// ============================================================
// MAIN TRADING LOOP
// ============================================================

let tradingInterval: ReturnType<typeof setInterval> | null = null;

export async function startTradingEngine() {
  if (tradingInterval) return;

  console.log("Trading engine starting — seeding data...");
  await seedHistoricalBars();
  await fetchAndCachePrices();
  await syncAlpacaState();
  console.log("Trading engine started (Alpaca live mode)");

  // Record initial equity
  if (cachedAlpacaAccount) {
    await storage.updatePortfolio({
      cash: parseFloat(cachedAlpacaAccount.cash),
      totalValue: parseFloat(cachedAlpacaAccount.portfolio_value),
    });
    await storage.addEquityPoint({
      timestamp: new Date().toISOString(),
      value: parseFloat(cachedAlpacaAccount.portfolio_value),
    });
  }

  tradingInterval = setInterval(async () => {
    try {
      // Refresh prices and account state
      await fetchAndCachePrices();
      await refreshOpenOptionMarks();
      await syncAlpacaState();

      // Update portfolio from real account
      if (cachedAlpacaAccount) {
        const equity = parseFloat(cachedAlpacaAccount.equity);
        const lastEquity = parseFloat(cachedAlpacaAccount.last_equity);
        await storage.updatePortfolio({
          cash: parseFloat(cachedAlpacaAccount.cash),
          totalValue: equity,
          dailyPnl: round2(equity - lastEquity),
          totalPnl: round2(equity - lastEquity),
        });
        await storage.addEquityPoint({
          timestamp: new Date().toISOString(),
          value: equity,
        });
      }

      // US session: flatten bot equity/options before the close (+ post-close cleanup if anything left)
      await endOfDayPass();

      // Check exits for bot-opened trades
      await checkAndCloseTrades();

      // Only open new trades during market hours (or crypto anytime)
      const isOpen = cachedMarketClock?.is_open ?? false;
      const botOpenTrades = await storage.getOpenTrades();
      if (botOpenTrades.length >= MAX_OPEN_TRADES) return;

      const symbols = isOpen ? WATCHLIST_STOCKS : CRYPTO_SYMBOLS;
      const priceCache = isOpen ? cachedStockData : cachedCryptoData;

      for (const symbol of symbols) {
        const priceData = priceCache[symbol];
        if (!priceData || priceData.price === 0) continue;

        // No new US stock/option entries in the pre-close flatten window
        if (!symbol.includes("/") && isPreCloseEodWindow()) continue;

        const signals = [
          momentumStrategy(priceData),
          meanReversionStrategy(priceData),
          sentimentStrategy(priceData),
        ];
        if (!symbol.includes("/")) signals.push(optionsStrategy(priceData));

        // Store signals for display
        for (const sig of signals) {
          await storage.createSignal({
            symbol: sig.symbol,
            strategy: sig.strategy,
            direction: sig.direction,
            strength: sig.strength,
            reason: sig.reason,
            timestamp: new Date().toISOString(),
          });
        }

        // Pick best signal weighted by strategy weights
        const agentState = await storage.getAgentReward();
        const weights = agentState ? JSON.parse(agentState.strategyWeights) : {};
        let bestSignal = signals[0];
        let bestScore = 0;

        for (const sig of signals) {
          const weight = weights[sig.strategy] || 0.25;
          const score = sig.strength * weight;
          if (sig.direction !== "neutral" && score > bestScore) {
            bestScore = score;
            bestSignal = sig;
          }
        }

        // Execute if strong enough (with throttle — ~40% chance to prevent overtrading)
        if (bestSignal.strength > 0.35 && bestSignal.direction !== "neutral") {
          if (Math.random() > 0.6) {
            await executeTrade(bestSignal, priceData);
          }
        }
      }
    } catch (error) {
      console.error("Trading engine error:", error);
    }
  }, 30000); // Run every 30 seconds
}

export function stopTradingEngine() {
  if (tradingInterval) {
    clearInterval(tradingInterval);
    tradingInterval = null;
    console.log("Trading engine stopped");
  }
}

// ============================================================
// PUBLIC API
// ============================================================

export function getMarketData(): { stocks: PriceData[]; crypto: PriceData[] } {
  return {
    stocks: WATCHLIST_STOCKS.map(s => cachedStockData[s]).filter(Boolean),
    crypto: CRYPTO_SYMBOLS.map(s => cachedCryptoData[s]).filter(Boolean),
  };
}

export function getWatchlistConfig() {
  return {
    stocks: [...WATCHLIST_STOCKS],
    crypto: [...CRYPTO_SYMBOLS],
    optionsEnabled: OPTIONS_TRADING_ENABLED,
    preferListedOptions: PREFER_LISTED_OPTIONS,
  };
}

export function getSymbolPrice(symbol: string): PriceData | null {
  const stockOrCrypto = cachedStockData[symbol] || cachedCryptoData[symbol];
  if (stockOrCrypto) return stockOrCrypto;
  const mark = cachedOptionMarks[symbol];
  if (mark != null && mark > 0) return syntheticPriceFromMark(symbol, mark);
  return null;
}
