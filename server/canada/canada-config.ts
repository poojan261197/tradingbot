export type CanadaMarketDataProvider = "alpha_vantage" | "fmp";

export const DEFAULT_CANADA_WATCHLIST = [
  "HPS.A",
  "SHOP",
  "RY",
  "TD",
  "BNS",
  "BMO",
  "CM",
  "ENB",
  "CNQ",
  "SU",
  "CNI",
  "CP",
  "WCN",
  "ATD",
  "TRI",
  "FTS",
  "EMA",
  "NA",
  "IFC",
  "POW",
  "BAM",
  "BN",
  "CSU",
  "DOL",
  "L",
  "MRU",
  "GSY",
  "DSG",
  "TOU",
  "WSP",
];

export interface CanadaConfig {
  signalsEnabled: boolean;
  paperTradingEnabled: boolean;
  provider: CanadaMarketDataProvider;
  watchlist: string[];
  maxSymbolsPerRun: number;
  refreshMinutes: number;
  providerDelayMs: number;
  dataTtlHours: number;
  startingCashCad: number;
  maxOpenTrades: number;
  tradeRiskFraction: number;
  minSignalStrength: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldDays: number;
  symbolOverrides: Record<string, string>;
}

function parseBooleanEnv(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  return normalized !== "0" && normalized !== "false" && normalized !== "no";
}

function parseIntEnv(key: string, fallback: number, bounds?: { min?: number; max?: number }): number {
  const raw = process.env[key];
  const parsed = raw == null ? NaN : parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  let next = parsed;
  if (bounds?.min != null) next = Math.max(bounds.min, next);
  if (bounds?.max != null) next = Math.min(bounds.max, next);
  return next;
}

function parseFloatEnv(key: string, fallback: number, bounds?: { min?: number; max?: number }): number {
  const raw = process.env[key];
  const parsed = raw == null ? NaN : Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  let next = parsed;
  if (bounds?.min != null) next = Math.max(bounds.min, next);
  if (bounds?.max != null) next = Math.min(bounds.max, next);
  return next;
}

function parseSymbolList(raw: string | undefined): string[] {
  return Array.from(
    new Set(
      (raw ?? DEFAULT_CANADA_WATCHLIST.join(","))
        .split(",")
        .map((item) => normalizeCanadaSymbol(item))
        .filter(Boolean),
    ),
  );
}

function parseProvider(raw: string | undefined): CanadaMarketDataProvider {
  const normalized = raw?.trim().toLowerCase();
  return normalized === "fmp" ? "fmp" : "alpha_vantage";
}

function parseSymbolOverrides(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const entry of raw.split(",")) {
    const [key, value] = entry.split("=");
    if (!key?.trim() || !value?.trim()) continue;
    out[normalizeCanadaSymbol(key)] = value.trim().toUpperCase();
  }
  return out;
}

export function getCanadaConfig(): CanadaConfig {
  return {
    signalsEnabled: parseBooleanEnv("CANADA_SIGNALS_ENABLED", false),
    paperTradingEnabled: parseBooleanEnv("CANADA_PAPER_TRADING_ENABLED", false),
    provider: parseProvider(process.env.CANADA_MARKET_DATA_PROVIDER),
    watchlist: parseSymbolList(process.env.CANADA_WATCHLIST),
    maxSymbolsPerRun: parseIntEnv("CANADA_MAX_SYMBOLS_PER_RUN", 25, { min: 1, max: 250 }),
    refreshMinutes: parseIntEnv("CANADA_REFRESH_MINUTES", 60, { min: 5, max: 24 * 60 }),
    providerDelayMs: parseIntEnv("CANADA_PROVIDER_DELAY_MS", 12_500, { min: 0, max: 120_000 }),
    dataTtlHours: parseIntEnv("CANADA_DATA_TTL_HOURS", 18, { min: 1, max: 168 }),
    startingCashCad: parseFloatEnv("CANADA_PAPER_CASH_CAD", 100_000, { min: 1_000, max: 100_000_000 }),
    maxOpenTrades: parseIntEnv("CANADA_MAX_OPEN_TRADES", 10, { min: 1, max: 100 }),
    tradeRiskFraction: parseFloatEnv("CANADA_TRADE_RISK_FRACTION", 0.05, { min: 0.001, max: 1 }),
    minSignalStrength: parseFloatEnv("CANADA_MIN_SIGNAL_STRENGTH", 0.55, { min: 0.05, max: 1 }),
    stopLossPct: parseFloatEnv("CANADA_STOP_LOSS_PCT", 0.04, { min: 0.001, max: 0.5 }),
    takeProfitPct: parseFloatEnv("CANADA_TAKE_PROFIT_PCT", 0.08, { min: 0.001, max: 1 }),
    maxHoldDays: parseIntEnv("CANADA_MAX_HOLD_DAYS", 10, { min: 1, max: 252 }),
    symbolOverrides: parseSymbolOverrides(process.env.CANADA_SYMBOL_OVERRIDES),
  };
}

export function normalizeCanadaSymbol(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return "";
  if (trimmed.startsWith("TSXV:")) return `TSXV:${trimmed.slice("TSXV:".length)}`;
  if (trimmed.startsWith("TSX:")) return `TSX:${trimmed.slice("TSX:".length)}`;
  return `TSX:${trimmed}`;
}

export function displayCanadaSymbol(symbol: string): string {
  return symbol.replace(/^TSXV:/, "").replace(/^TSX:/, "");
}

export function canadaExchange(symbol: string): "TSX" | "TSXV" {
  return symbol.startsWith("TSXV:") ? "TSXV" : "TSX";
}

export function providerSymbolForCanadaSymbol(
  symbol: string,
  provider: CanadaMarketDataProvider,
  overrides: Record<string, string> = {},
): string {
  const normalized = normalizeCanadaSymbol(symbol);
  const override = overrides[normalized];
  if (override) return override;
  const display = displayCanadaSymbol(normalized);
  const exchange = canadaExchange(normalized);
  const classSafe = display.replace(/\./g, "-");
  if (provider === "fmp") {
    return `${classSafe}.${exchange === "TSXV" ? "V" : "TO"}`;
  }
  return `${classSafe}.${exchange === "TSXV" ? "TRV" : "TRT"}`;
}
