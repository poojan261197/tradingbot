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
  restartAlpacaMarketDataStreams, getPrimaryMarketRegime,
  getDynamicExitSnapshot, getHistoricalPriceSeries, getWatchlistConfig, getSymbolMarketRegime,
} from "./trading-engine";
import {
  backfillTradeFeatures,
  buildCalibrationReport,
  summarizeHistoricalMlPerformance,
  trainLogisticModel,
} from "./ml/model-training";
import { summarizeShadowEvaluations } from "./ml/shadow-evaluation";
import {
  computeKellySizing,
  resolveSectorForSymbol,
  summarizePortfolioCorrelation,
  summarizeSectorExposure,
} from "./risk/portfolio-risk";
import * as alpaca from "./alpaca-client";
import { getBatchSentiment, isSentimentAligned, type SentimentResult } from "./sentiment/sentiment-scorer";
import { isNewsApiConfigured, getNewsApiKeyHint } from "./sentiment/news-aggregator";

const alpacaCredsBodySchema = z.object({
  apiKeyId: z.string().trim().min(8, "API key ID is too short"),
  apiSecretKey: z.string().trim().min(8, "API secret is too short"),
});

const mlBackfillBodySchema = z.object({
  dryRun: z.boolean(),
  limit: z.number().int().positive().max(1000).optional(),
  strategyFilter: z.string().trim().optional(),
});

const mlTrainBodySchema = z.object({
  persist: z.boolean().optional(),
});

const mlPromoteBodySchema = z.object({
  modelVersion: z.string().trim().optional(),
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

function normalizeMlDecision(value: string | null | undefined): "allow" | "block" | "unknown" {
  return value === "allow" || value === "block" ? value : "unknown";
}

function normalizeSignalStatus(
  value: string | null | undefined,
  reason?: string | null,
): "candidate" | "filtered" | "executed" {
  if (value === "filtered" || value === "executed") return value;
  if (reason?.startsWith("EXECUTED:")) return "executed";
  if (reason?.startsWith("FILTERED:")) return "filtered";
  return "candidate";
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

  app.post("/api/admin/ml/backfill", async (req, res) => {
    const parsed = mlBackfillBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const report = await backfillTradeFeatures(parsed.data);
      res.json(report);
    } catch (err) {
      console.error("[admin/ml/backfill]", err);
      res.status(500).json({
        error: "Backfill failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/ml/train", async (req, res) => {
    const parsed = mlTrainBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const report = await trainLogisticModel({ persist: parsed.data.persist !== false });
      res.json(report);
    } catch (err) {
      console.error("[admin/ml/train]", err);
      res.status(500).json({
        error: "Training failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/ml/promote", async (req, res) => {
    const parsed = mlPromoteBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const [shadowRows, runtimeConfig, latestModel] = await Promise.all([
        storage.getRecentShadowEvaluations(500),
        storage.getMlRuntimeConfig(),
        storage.getLatestMlModel(),
      ]);
      const shadowSummary = summarizeShadowEvaluations(shadowRows, runtimeConfig);
      const targetModel = parsed.data.modelVersion || latestModel?.version || "logistic-v1";
      if (!latestModel || latestModel.version !== targetModel) {
        return res.status(400).json({
          error: "Promotion failed",
          message: `No trained ${targetModel} model is available to promote.`,
        });
      }
      if (!shadowSummary.promotionGate.canPromote) {
        return res.status(400).json({
          error: "Promotion gate not met",
          shadowSummary,
        });
      }

      const updated = await storage.saveMlRuntimeConfig({
        liveModel: targetModel,
        shadowModel: runtimeConfig.liveModel,
        shadowModeEnabled: 1,
        promotedAt: new Date().toISOString(),
      });
      res.json({ ok: true, runtimeConfig: updated, shadowSummary });
    } catch (err) {
      console.error("[admin/ml/promote]", err);
      res.status(500).json({
        error: "Promotion failed",
        message: (err as Error).message,
      });
    }
  });

  // Dashboard summary — merges real Alpaca data + bot signals
  app.get("/api/dashboard", async (req, res) => {
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const [portfolio, agentReward, botOpenTrades, signals, equityCurve, closedTrades, latestMlModel, shadowRows, runtimeConfig] = await Promise.all([
      storage.getPortfolio(),
      storage.getAgentReward(),
      storage.getOpenTrades(),
      storage.getSignalsForTorontoDay(calendarDay, 500),
      storage.getEquityCurve(),
      storage.getClosedTrades(),
      storage.getLatestMlModel(),
      storage.getRecentShadowEvaluations(500),
      storage.getMlRuntimeConfig(),
    ]);

    const marketData = getMarketData();
    const alpacaPositions = getAlpacaPositions();
    const alpacaAccount = getAlpacaAccount();
    const clock = getAlpacaClock();
    const marketRegime = getPrimaryMarketRegime();
    const watchlistConfig = getWatchlistConfig();
    const mlSummary = summarizeHistoricalMlPerformance(closedTrades.slice(0, 500));
    const mlTrainingReport = buildCalibrationReport(closedTrades.slice(0, 500), latestMlModel);
    const shadowSummary = summarizeShadowEvaluations(shadowRows, runtimeConfig);

    const openBotBySymbol = new Map(
      botOpenTrades.map((t) => [t.symbol, t] as const),
    );
    const alpacaSymbols = new Set(alpacaPositions.map((p) => p.symbol));

    // One row per Alpaca position; overlay open bot trade metadata when this app opened it.
    const positions = alpacaPositions.map((pos) => {
      const bot = openBotBySymbol.get(pos.symbol);
      const isBotLeg = bot != null;
      const dynamicExit = getDynamicExitSnapshot(pos.symbol);
      const sector = resolveSectorForSymbol(pos.symbol);
      return {
        id: isBotLeg ? bot.id : 0,
        symbol: pos.symbol,
        sector,
        side: pos.side,
        type: pos.asset_class === "us_option" ? "option" : pos.asset_class === "crypto" ? "crypto" : "stock",
        strategy: isBotLeg ? bot.strategy : "existing",
        quantity: parseFloat(pos.qty),
        entryPrice: parseFloat(pos.avg_entry_price),
        currentPrice: parseFloat(pos.current_price),
        unrealizedPnl: parseFloat(pos.unrealized_pl),
        unrealizedPnlPct: parseFloat(pos.unrealized_plpc) * 100,
        confidence: isBotLeg ? bot.confidence : 0,
        mlProbability: isBotLeg ? bot.mlProbability : null,
        mlConfidence: isBotLeg ? bot.mlConfidence : null,
        mlDecision: isBotLeg ? normalizeMlDecision(bot.mlDecision) : "unknown",
        mlModel: isBotLeg ? bot.mlModel : null,
        timestamp: isBotLeg ? bot.timestamp : "",
        signal: isBotLeg ? bot.signal : "Opened outside this bot (Alpaca position)",
        marketValue: parseFloat(pos.market_value),
        costBasis: parseFloat(pos.cost_basis),
        dynamicStopLossPct: dynamicExit?.stopLossPct ?? null,
        dynamicTakeProfitPct: dynamicExit?.takeProfitPct ?? null,
        atrPct: dynamicExit?.atrPct ?? null,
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
      const dynamicExit = getDynamicExitSnapshot(trade.symbol);
      const sector = resolveSectorForSymbol(trade.symbol);
      positions.push({
        id: trade.id,
        symbol: trade.symbol,
        sector,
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
        mlProbability: trade.mlProbability,
        mlConfidence: trade.mlConfidence,
        mlDecision: normalizeMlDecision(trade.mlDecision),
        mlModel: trade.mlModel,
        timestamp: trade.timestamp,
        signal: trade.signal,
        marketValue: trade.quantity * priceData.price,
        costBasis: trade.quantity * trade.entryPrice,
        dynamicStopLossPct: dynamicExit?.stopLossPct ?? null,
        dynamicTakeProfitPct: dynamicExit?.takeProfitPct ?? null,
        atrPct: dynamicExit?.atrPct ?? null,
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

    const portfolioValue = accountData?.portfolioValue ?? portfolio.totalValue;
    const grossExposure = positions.reduce((sum, pos) => sum + Math.abs(pos.marketValue), 0);
    const largestPositionValue = positions.reduce(
      (max, pos) => Math.max(max, Math.abs(pos.marketValue)),
      0,
    );
    const botRiskSymbols = botOpenTrades
      .map((trade) => trade.symbol)
      .filter((symbol) => getHistoricalPriceSeries(symbol).length >= 21);
    const correlationSnapshot = summarizePortfolioCorrelation({
      symbols: botRiskSymbols,
      priceHistory: Object.fromEntries(
        botRiskSymbols.map((symbol) => [symbol, getHistoricalPriceSeries(symbol)]),
      ),
      lookback: 20,
      highCorrelationThreshold: 0.6,
    });
    const sectorExposure = summarizeSectorExposure({
      positions: positions.map((pos) => ({
        symbol: pos.symbol,
        marketValue: pos.marketValue,
      })),
      portfolioValue,
    });
    const kellySnapshot = computeKellySizing({
      winRate: agentReward?.winRate ?? 0,
      totalTrades: agentReward?.totalTrades ?? 0,
      rewardRiskRatio: Number(process.env.TRADE_TAKE_PROFIT_RR ?? "2") || 2,
      kellyFraction: Number(process.env.KELLY_FRACTION ?? "0.3") || 0.3,
      baseMaxPositionPct: Number(process.env.TRADE_MAX_POSITION_FRACTION ?? "0.05") || 0.05,
    });
    const avgDynamicStopLossPct =
      positions.length > 0
        ? positions.reduce((sum, pos) => sum + (pos.dynamicStopLossPct ?? 0), 0) / positions.length
        : 0;
    const avgDynamicTakeProfitPct =
      positions.length > 0
        ? positions.reduce((sum, pos) => sum + (pos.dynamicTakeProfitPct ?? 0), 0) / positions.length
        : 0;
    const estimatedPortfolioRiskPct =
      portfolioValue > 0
        ? positions.reduce((sum, pos) => {
            const stopPct = pos.dynamicStopLossPct ?? 0;
            return sum + Math.abs(pos.costBasis) * stopPct;
          }, 0) / portfolioValue
        : 0;
    const enrichedSignals = signals.map((signal) => ({
      ...signal,
      rawDirection: signal.rawDirection ?? signal.direction,
      rawStrength: signal.rawStrength ?? signal.strength,
      status: normalizeSignalStatus(signal.status, signal.reason),
      mlProbability: signal.mlProbability ?? null,
      mlConfidence: signal.mlConfidence ?? null,
      mlDecision: normalizeMlDecision(signal.mlDecision),
      mlThreshold: signal.mlThreshold ?? null,
      mlModel: signal.mlModel ?? null,
    }));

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
      riskSummary: {
        openPositionCount: positions.length,
        grossExposure,
        grossExposurePct: portfolioValue > 0 ? grossExposure / portfolioValue : 0,
        largestPositionValue,
        largestPositionPct: portfolioValue > 0 ? largestPositionValue / portfolioValue : 0,
        estimatedPortfolioRiskPct,
        avgDynamicStopLossPct,
        avgDynamicTakeProfitPct,
        maxPairCorrelation: correlationSnapshot.maxCorrelation,
        averagePairCorrelation: correlationSnapshot.averageCorrelation,
        highCorrelationPairs: correlationSnapshot.highCorrelationPairs,
        sectorExposure: sectorExposure.slice(0, 5),
        topSector: sectorExposure[0] ?? null,
        kellyMultiplier: kellySnapshot.multiplier,
        kellyRecommendedMaxPositionPct: kellySnapshot.recommendedMaxPositionPct,
        kellyEnoughHistory: kellySnapshot.enoughHistory,
      },
      mlSummary,
      mlTrainingReport,
      shadowSummary,
      signals: enrichedSignals,
      equityCurve: equityCurve.slice(-100),
      marketData,
      marketRegime,
      watchlistConfig,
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

  // ============================================================
  // SENTIMENT API ENDPOINTS
  // ============================================================

  // Get sentiment API configuration status
  app.get("/api/sentiment/config", async (_req, res) => {
    res.json({
      configured: isNewsApiConfigured(),
      keyHint: getNewsApiKeyHint(),
    });
  });

  // Get batch sentiment for watchlist symbols
  app.get("/api/sentiment", async (_req, res) => {
    if (!isNewsApiConfigured()) {
      return res.status(503).json({
        error: "Finnhub API not configured",
        message: "Set FINNHUB_API_KEY in environment or .env file",
      });
    }

    try {
      // Import watchlist from trading-engine
      const { WATCHLIST_STOCKS } = await import("./trading-engine");
      const sentiments = await getBatchSentiment(WATCHLIST_STOCKS);
      res.json(sentiments);
    } catch (err) {
      console.error("[sentiment] Failed to fetch batch sentiment:", err);
      res.status(500).json({ error: "Failed to fetch sentiment data" });
    }
  });

  // Get sentiment for specific symbol
  app.get("/api/sentiment/:symbol", async (req, res) => {
    if (!isNewsApiConfigured()) {
      return res.status(503).json({
        error: "Finnhub API not configured",
        message: "Set FINNHUB_API_KEY in environment or .env file",
      });
    }

    try {
      const { symbol } = req.params;
      const sentiment = await getBatchSentiment([symbol]);
      res.json(sentiment[symbol] || null);
    } catch (err) {
      console.error("[sentiment] Failed to fetch sentiment:", err);
      res.status(500).json({ error: "Failed to fetch sentiment data" });
    }
  });

  // Check if sentiment aligns with trade direction
  const sentimentCheckSchema = z.object({
    symbol: z.string(),
    direction: z.enum(["bullish", "bearish"]),
  });

  app.post("/api/sentiment/check", async (req, res) => {
    if (!isNewsApiConfigured()) {
      return res.json({
        aligned: true,
        reason: "Sentiment API not configured - allowing trade",
        sentiment: { score: 0, confidence: 0 },
      });
    }

    const parsed = sentimentCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const { symbol, direction } = parsed.data;
      const sentiments = await getBatchSentiment([symbol]);
      const sentiment = sentiments[symbol];

      if (!sentiment || sentiment.confidence < 0.3) {
        return res.json({
          aligned: true,
          reason: "Low sentiment confidence - allowing trade",
          sentiment,
        });
      }

      const tradeSide = direction === "bullish" ? "buy" : "sell";
      const aligned = isSentimentAligned(sentiment.score, tradeSide, 0.3);

      res.json({
        aligned,
        reason: aligned
          ? `Sentiment (${sentiment.score.toFixed(2)}) supports ${direction} trade`
          : `Sentiment (${sentiment.score.toFixed(2)}) conflicts with ${direction} trade`,
        sentiment,
      });
    } catch (err) {
      console.error("[sentiment] Check failed:", err);
      res.status(500).json({ error: "Failed to check sentiment" });
    }
  });
}
