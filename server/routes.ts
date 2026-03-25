import type { Express } from "express";
import { type Server } from "http";
import { z } from "zod";
import { CHART_PAGE_SYMBOLS } from "@shared/chart-symbols";
import { isValidCalendarDayParam, torontoTodayYmd } from "@shared/toronto-time";
import { storage } from "./storage";
import { attachChartWebSocket } from "./chart-ws";
import {
  startTradingEngine, stopTradingEngine, getMarketData, getSymbolPrice,
  getAlpacaPositions, getAlpacaAccount, getAlpacaClock, syncAlpacaState,
  restartAlpacaMarketDataStreams,
} from "./trading-engine";
import * as alpaca from "./alpaca-client";

const alpacaCredsBodySchema = z.object({
  apiKeyId: z.string().trim().min(8, "API key ID is too short"),
  apiSecretKey: z.string().trim().min(8, "API secret is too short"),
});

function resolveQueryCalendarDay(queryDay: unknown): string {
  if (typeof queryDay === "string" && isValidCalendarDayParam(queryDay)) {
    return queryDay;
  }
  return torontoTodayYmd();
}

function maskKeyIdPreview(keyId: string): string {
  const k = keyId.trim();
  if (k.length <= 4) return "****";
  return `…${k.slice(-4)}`;
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<void> {
  attachChartWebSocket(httpServer);

  const chartTimeframeSchema = z.enum(["1Min", "5Min", "15Min", "30Min", "1Hour"]);

  app.get("/api/charts/bars", async (req, res) => {
    try {
      const tfRaw = typeof req.query.timeframe === "string" ? req.query.timeframe : "15Min";
      const tfParsed = chartTimeframeSchema.safeParse(tfRaw);
      const timeframe = tfParsed.success ? tfParsed.data : "15Min";
      const limit = Math.min(500, Math.max(30, parseInt(String(req.query.limit ?? "200"), 10) || 200));
      const bars = await alpaca.getStockBars([...CHART_PAGE_SYMBOLS], timeframe, limit);
      res.json({ timeframe, symbols: [...CHART_PAGE_SYMBOLS], bars });
    } catch (err) {
      console.error("[charts/bars]", err);
      res.status(500).json({ error: "Failed to fetch bars", message: (err as Error).message });
    }
  });

  app.get("/api/admin/alpaca-credentials", async (_req, res) => {
    const row = await storage.getAlpacaCredentials();
    const dbKey = row?.apiKeyId?.trim();
    const dbSecret = row?.apiSecretKey?.trim();
    if (dbKey && dbSecret) {
      return res.json({
        configured: true,
        source: "database" as const,
        keyIdPreview: maskKeyIdPreview(dbKey),
        updatedAt: row!.updatedAt,
      });
    }
    const envK = process.env.APCA_API_KEY_ID?.trim();
    const envS = process.env.APCA_API_SECRET_KEY?.trim();
    if (envK && envS) {
      return res.json({
        configured: true,
        source: "environment" as const,
        keyIdPreview: maskKeyIdPreview(envK),
        updatedAt: null,
      });
    }
    res.json({
      configured: false,
      source: "none" as const,
      keyIdPreview: null,
      updatedAt: null,
    });
  });

  app.put("/api/admin/alpaca-credentials", async (req, res) => {
    const parsed = alpacaCredsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    await storage.saveAlpacaCredentials(parsed.data);
    await alpaca.refreshAlpacaCredentials();
    restartAlpacaMarketDataStreams();
    try {
      await syncAlpacaState();
    } catch (e) {
      console.warn("[admin] Alpaca sync after saving credentials failed:", e);
    }
    res.json({ ok: true });
  });

  app.delete("/api/admin/alpaca-credentials", async (_req, res) => {
    await storage.clearAlpacaCredentials();
    await alpaca.refreshAlpacaCredentials();
    restartAlpacaMarketDataStreams();
    try {
      await syncAlpacaState();
    } catch (e) {
      console.warn("[admin] Alpaca sync after clearing credentials failed:", e);
    }
    res.json({ ok: true });
  });

  // Start the trading engine
  startTradingEngine();

  // Dashboard summary — merges real Alpaca data + bot signals
  app.get("/api/dashboard", async (req, res) => {
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const [portfolio, agentReward, botOpenTrades, signals, equityCurve] = await Promise.all([
      storage.getPortfolio(),
      storage.getAgentReward(),
      storage.getOpenTrades(),
      storage.getSignalsForTorontoDay(calendarDay, 500),
      storage.getEquityCurve(),
    ]);

    const marketData = getMarketData();
    const alpacaPositions = getAlpacaPositions();
    const alpacaAccount = getAlpacaAccount();
    const clock = getAlpacaClock();

    const openBotBySymbol = new Map(
      botOpenTrades.map((t) => [t.symbol, t] as const),
    );
    const alpacaSymbols = new Set(alpacaPositions.map((p) => p.symbol));

    // One row per Alpaca position; overlay open bot trade metadata when this app opened it.
    const positions = alpacaPositions.map((pos) => {
      const bot = openBotBySymbol.get(pos.symbol);
      const isBotLeg = bot != null;
      return {
        id: isBotLeg ? bot.id : 0,
        symbol: pos.symbol,
        side: pos.side,
        type: pos.asset_class === "us_option" ? "option" : pos.asset_class === "crypto" ? "crypto" : "stock",
        strategy: isBotLeg ? bot.strategy : "existing",
        quantity: parseFloat(pos.qty),
        entryPrice: parseFloat(pos.avg_entry_price),
        currentPrice: parseFloat(pos.current_price),
        unrealizedPnl: parseFloat(pos.unrealized_pl),
        unrealizedPnlPct: parseFloat(pos.unrealized_plpc) * 100,
        confidence: isBotLeg ? bot.confidence : 0,
        timestamp: isBotLeg ? bot.timestamp : "",
        signal: isBotLeg ? bot.signal : "Opened outside this bot (Alpaca position)",
        marketValue: parseFloat(pos.market_value),
        costBasis: parseFloat(pos.cost_basis),
      };
    });

    // Bot-open rows only when Alpaca has not listed the position yet (timing / sync lag)
    for (const trade of botOpenTrades) {
      if (alpacaSymbols.has(trade.symbol)) continue;
      const priceData = getSymbolPrice(trade.symbol);
      if (!priceData) continue;
      const unrealizedPnl = trade.side === "buy"
        ? (priceData.price - trade.entryPrice) * trade.quantity
        : (trade.entryPrice - priceData.price) * trade.quantity;
      positions.push({
        id: trade.id,
        symbol: trade.symbol,
        side: trade.side,
        type: trade.type,
        strategy: trade.strategy,
        quantity: trade.quantity,
        entryPrice: trade.entryPrice,
        currentPrice: priceData.price,
        unrealizedPnl: Math.round(unrealizedPnl * 100) / 100,
        unrealizedPnlPct: trade.entryPrice > 0
          ? Math.round((unrealizedPnl / (trade.entryPrice * trade.quantity)) * 10000) / 100
          : 0,
        confidence: trade.confidence,
        timestamp: trade.timestamp,
        signal: trade.signal,
        marketValue: trade.quantity * priceData.price,
        costBasis: trade.quantity * trade.entryPrice,
      });
    }

    // Real account data
    const accountData = alpacaAccount ? {
      cash: parseFloat(alpacaAccount.cash),
      equity: parseFloat(alpacaAccount.equity),
      lastEquity: parseFloat(alpacaAccount.last_equity),
      buyingPower: parseFloat(alpacaAccount.buying_power),
      portfolioValue: parseFloat(alpacaAccount.portfolio_value),
      longMarketValue: parseFloat(alpacaAccount.long_market_value),
      optionsBuyingPower: parseFloat(alpacaAccount.options_buying_power),
      patternDayTrader: alpacaAccount.pattern_day_trader,
      tradingBlocked: alpacaAccount.trading_blocked,
    } : null;

    res.json({
      resolvedCalendarDay: calendarDay,
      portfolio: {
        ...portfolio,
        // Override with real Alpaca data
        cash: accountData?.cash ?? portfolio.cash,
        totalValue: accountData?.portfolioValue ?? portfolio.totalValue,
        dailyPnl: accountData ? Math.round((accountData.equity - accountData.lastEquity) * 100) / 100 : portfolio.dailyPnl,
        totalPnl: accountData ? Math.round((accountData.equity - accountData.lastEquity) * 100) / 100 : portfolio.totalPnl,
      },
      accountData,
      agentReward,
      positions,
      signals,
      equityCurve: equityCurve.slice(-100),
      marketData,
      isMarketOpen: clock?.is_open ?? false,
      nextOpen: clock?.next_open ?? null,
      nextClose: clock?.next_close ?? null,
    });
  });

  // All trades (bot) — optional ?day=YYYY-MM-DD (Toronto calendar day, default today)
  app.get("/api/trades", async (req, res) => {
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const trades = await storage.getTradesForTorontoDay(calendarDay);
    res.json(trades);
  });

  // Closed trades (bot)
  app.get("/api/trades/closed", async (_req, res) => {
    const trades = await storage.getClosedTrades();
    res.json(trades);
  });

  // Real Alpaca orders
  app.get("/api/orders", async (_req, res) => {
    try {
      const orders = await alpaca.getOrders("all", 30);
      res.json(orders);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch orders" });
    }
  });

  // Portfolio
  app.get("/api/portfolio", async (_req, res) => {
    const portfolio = await storage.getPortfolio();
    res.json(portfolio);
  });

  // Agent reward/performance
  app.get("/api/agent", async (_req, res) => {
    const reward = await storage.getAgentReward();
    res.json(reward);
  });

  // Market data
  app.get("/api/market", async (_req, res) => {
    const data = getMarketData();
    res.json(data);
  });

  // Equity curve
  app.get("/api/equity", async (_req, res) => {
    const curve = await storage.getEquityCurve();
    res.json(curve);
  });

  // Signals — optional ?day=YYYY-MM-DD (Toronto calendar day, default today)
  app.get("/api/signals", async (req, res) => {
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const signals = await storage.getSignalsForTorontoDay(calendarDay, 500);
    res.json(signals);
  });

  // Real Alpaca account
  app.get("/api/account", async (_req, res) => {
    try {
      const account = await alpaca.getAccount();
      res.json(account);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch account" });
    }
  });

  // Portfolio history from Alpaca
  app.get("/api/portfolio-history", async (_req, res) => {
    try {
      const history = await alpaca.getPortfolioHistory("1W", "1H");
      res.json(history);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch portfolio history" });
    }
  });

  // Engine control
  app.post("/api/engine/start", async (_req, res) => {
    startTradingEngine();
    res.json({ status: "started" });
  });

  app.post("/api/engine/stop", async (_req, res) => {
    stopTradingEngine();
    res.json({ status: "stopped" });
  });
}
