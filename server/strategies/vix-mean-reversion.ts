export const vixMeanReversionSpec = {
  id: "vix_mean_reversion",
  status: "research_only",
  description: "Low-frequency volatility shock mean-reversion using SPY primary and tiny short-vol proxy variants.",
  requiredData: [
    "vix_daily_ohlc",
    "spy_daily_ohlcv",
    "optional_svxy_uvxy_daily_ohlcv",
    "macro_event_context",
  ],
  entry: {
    vixRise3dPctMin: 0.2,
    vixLevelMin: 25,
    vixAbove20dMa: true,
    primaryInstrument: "SPY",
    optionalProxyVariant: "SVXY_tiny_size",
    maxOpenPositions: 1,
  },
  exit: {
    target: "vix_returns_to_20d_ma",
    stop: "vix_rises_another_15pct_from_trigger",
    timeStopTradingDays: 10,
  },
  risk: {
    svxyMaxAccountPct: 0.02,
    leveragedVolNormalSizeAllowed: false,
  },
} as const;
