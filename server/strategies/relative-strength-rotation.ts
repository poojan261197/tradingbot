export const relativeStrengthRotationSpec = {
  id: "relative_strength_rotation",
  status: "research_only",
  description: "Daily long-only relative strength rotation with SPY market filter.",
  requiredData: [
    "top_200_daily_ohlcv",
    "spy_daily_ohlcv",
    "no_lookahead_liquidity_ranking",
  ],
  entry: {
    rankMetric: "20d_return_divided_by_20d_volatility",
    rankBucket: "top_decile",
    trendFilter: "close_above_50d_ma",
    relativeStrengthFilter: "5d_relative_strength_vs_spy_increasing",
    chaseFilter: "skip_if_5d_return_gt_8pct",
    maxPositions: 5,
  },
  exit: {
    stopLossPct: 0.04,
    profitTargetPct: 0.08,
    rankExit: "exit_if_rank_below_50th_percentile",
    timeStopTradingDays: 15,
  },
  marketFilter: "trade_only_when_spy_above_20d_ma",
} as const;
