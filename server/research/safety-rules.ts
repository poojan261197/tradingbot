import { assessCorrelationRisk, resolveSectorForSymbol, summarizeSectorExposure } from "../risk/portfolio-risk";

export interface SafetyOrderIntent {
  symbol: string;
  side: "buy" | "sell" | "short";
  assetType: "stock" | "crypto" | "option";
  quantity: number;
  limitPrice: number;
  expectedValuePct: number;
  sector?: string;
  nowIso: string;
}

export interface SafetyPortfolioState {
  buyingPower: number;
  portfolioValue: number;
  openPositions: Array<{ symbol: string; marketValue: number }>;
  recentClosedAtBySymbol?: Record<string, string>;
  priceHistory?: Record<string, number[]>;
}

export interface SafetyRulesConfig {
  maxOpenTrades: number;
  symbolCooldownMinutes: number;
  maxSectorExposurePct: number;
  maxCorrelation: number;
  reduceCorrelationAt: number;
  correlationLookback: number;
  optionsEnabled: boolean;
  minExpectedValuePct: number;
  marketOpen: boolean;
  lateDayCutoffIso?: string | null;
}

export interface SafetyDecision {
  allowed: boolean;
  sizeMultiplier: number;
  reasons: string[];
}

function normalizeSymbol(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export function evaluateResearchExecutionSafety(params: {
  intent: SafetyOrderIntent;
  portfolio: SafetyPortfolioState;
  config: SafetyRulesConfig;
}): SafetyDecision {
  const reasons: string[] = [];
  let sizeMultiplier = 1;
  const intent = params.intent;
  const config = params.config;
  const portfolio = params.portfolio;
  const normalizedIntent = normalizeSymbol(intent.symbol);
  const openSymbols = portfolio.openPositions.map((position) => normalizeSymbol(position.symbol));

  if (!config.marketOpen && intent.assetType !== "crypto") {
    reasons.push("Market is closed for non-crypto entries.");
  }
  if (config.lateDayCutoffIso && intent.nowIso >= config.lateDayCutoffIso && intent.assetType !== "crypto") {
    reasons.push("Late-day cutoff blocks new non-crypto entries.");
  }
  if (portfolio.openPositions.length >= config.maxOpenTrades) {
    reasons.push(`Max open trades reached (${portfolio.openPositions.length}/${config.maxOpenTrades}).`);
  }
  if (openSymbols.includes(normalizedIntent)) {
    reasons.push(`Duplicate position blocked for ${intent.symbol}.`);
  }
  const lastClosedAt = portfolio.recentClosedAtBySymbol?.[normalizedIntent] ?? portfolio.recentClosedAtBySymbol?.[intent.symbol];
  if (lastClosedAt) {
    const minutesSinceClose = (new Date(intent.nowIso).getTime() - new Date(lastClosedAt).getTime()) / 60_000;
    if (minutesSinceClose < config.symbolCooldownMinutes) {
      reasons.push(`Symbol cooldown active (${Math.max(0, Math.floor(minutesSinceClose))}m elapsed).`);
    }
  }
  if (intent.assetType === "crypto" && intent.side !== "buy") {
    reasons.push("Crypto is long-only in Alpaca paper validation.");
  }
  if (intent.assetType === "option" && !config.optionsEnabled) {
    reasons.push("Options are disabled by default.");
  }
  const notional = intent.quantity * intent.limitPrice;
  if (notional > portfolio.buyingPower) {
    reasons.push(`Order notional ${round(notional)} exceeds buying power ${round(portfolio.buyingPower)}.`);
  }
  if (intent.expectedValuePct < config.minExpectedValuePct) {
    reasons.push(`Expected value ${intent.expectedValuePct} below minimum ${config.minExpectedValuePct}.`);
  }

  const sector = intent.sector ?? resolveSectorForSymbol(intent.symbol);
  const exposure = summarizeSectorExposure({
    positions: portfolio.openPositions,
    portfolioValue: portfolio.portfolioValue,
  }).find((row) => row.sector === sector);
  const nextSectorWeight = portfolio.portfolioValue > 0
    ? ((exposure?.marketValue ?? 0) + notional) / portfolio.portfolioValue
    : 0;
  if (nextSectorWeight > config.maxSectorExposurePct) {
    reasons.push(`Sector exposure cap exceeded for ${sector} (${round(nextSectorWeight, 4)} > ${config.maxSectorExposurePct}).`);
  }

  const correlationRisk = assessCorrelationRisk({
    symbol: normalizedIntent,
    openSymbols,
    priceHistory: portfolio.priceHistory ?? {},
    maxCorrelation: config.maxCorrelation,
    reduceAt: config.reduceCorrelationAt,
    lookback: config.correlationLookback,
  });
  if (!correlationRisk.allowed && correlationRisk.reason) {
    reasons.push(correlationRisk.reason);
  }
  sizeMultiplier *= correlationRisk.sizeMultiplier;

  return {
    allowed: reasons.length === 0,
    sizeMultiplier: round(sizeMultiplier, 4),
    reasons,
  };
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
