export const openingRangeBreakoutSpec = {
  id: "opening_range_breakout",
  status: "research_only",
  description: "Intraday opening-range breakout with volume confirmation and no overnight holds.",
  requiredData: [
    "30min_intraday_ohlcv",
    "vix_daily_or_open_level",
    "earnings_calendar",
    "america_new_york_session_mapping",
  ],
  entry: {
    openingRange: "09:30_to_10:00_America_New_York",
    volumeFilter: "breakout_volume_gt_150pct_of_30min_average",
    maxOpeningRangeWidthPct: 0.02,
    maxTradesPerSymbolPerDay: 1,
    directions: ["long_breakout", "short_breakdown"],
  },
  exit: {
    stop: "back_inside_opening_range",
    target: "2x_opening_range_width",
    hardFlatTime: "15:45_America_New_York",
    overnight: false,
  },
  marketFilter: {
    vixBelow15: "half_size",
    vix15To30: "normal_size",
    vixAbove35: "skip_day",
    skipEarningsDays: true,
  },
} as const;
