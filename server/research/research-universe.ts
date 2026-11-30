import { DEFAULT_STOCK_WATCHLIST } from "../default-watchlists";

const BASE_RESEARCH_SYMBOLS = [
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "AAPL",
  "MSFT",
  "NVDA",
  "AMZN",
  "META",
  "GOOGL",
  "GOOG",
  "TSLA",
  "AMD",
  "AVGO",
  "JPM",
  "BAC",
  "XOM",
  "CVX",
  "COST",
  "WMT",
  ...DEFAULT_STOCK_WATCHLIST,
];

const NON_STOCK_BREADTH_SYMBOLS = new Set([
  "SPY",
  "QQQ",
  "IWM",
  "DIA",
  "XLK",
  "XLF",
  "XLE",
  "XLI",
  "XLV",
  "XLY",
  "XLP",
  "SMH",
  "SOXL",
  "SVXY",
  "UVXY",
  "$VIX",
]);

export const DEFAULT_RESEARCH_BACKFILL_SYMBOLS = Array.from(new Set(BASE_RESEARCH_SYMBOLS)).slice(0, 50);

export const DEFAULT_RESEARCH_STOCK_UNIVERSE = DEFAULT_RESEARCH_BACKFILL_SYMBOLS
  .filter((symbol) => !NON_STOCK_BREADTH_SYMBOLS.has(symbol));
