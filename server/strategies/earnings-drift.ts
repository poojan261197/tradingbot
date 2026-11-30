export const earningsDriftSpec = {
  id: "earnings_drift",
  status: "research_only",
  description: "Post-earnings announcement drift after fundamental beats and controlled gap follow-through.",
  requiredData: [
    "earnings_calendar",
    "eps_actual_vs_estimate",
    "revenue_actual_vs_estimate",
    "guidance_classification",
    "daily_ohlcv",
    "open_plus_30min_entry_proxy_or_intraday_bars",
  ],
  entry: {
    earningsDayGapPctMin: 0.03,
    epsBeatRequired: true,
    revenueBeatRequired: true,
    guidanceAllowed: ["raised", "maintained"],
    enter: "day_after_earnings_open_plus_30min",
    skipIfBeyondGapPricePct: 0.01,
  },
  exit: {
    stopLossPct: 0.05,
    profitTargetPct: 0.1,
    timeStopTradingDays: 10,
    gapGivebackExitPct: 0.5,
  },
  universe: {
    minMarketCapUsd: 5_000_000_000,
    minAverageDailyVolume: 2_000_000,
    minPrice: 20,
  },
} as const;
