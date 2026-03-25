/** Symbols shown on the live multi-chart page (Alpaca US equities). */
export const CHART_PAGE_SYMBOLS = [
  "NVDA",
  "TSLA",
  "PLTR",
  "NFLX",
  "AMD",
  "GOOGL",
] as const;

export type ChartPageSymbol = (typeof CHART_PAGE_SYMBOLS)[number];
