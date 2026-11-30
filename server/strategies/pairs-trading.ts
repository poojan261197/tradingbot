export const pairsTradingSpec = {
  id: "statistical_pairs_trading",
  status: "research_only",
  description: "Market-neutral same-sector statistical spread mean reversion.",
  requiredData: [
    "adjusted_daily_ohlcv_for_pair_members",
    "corporate_action_adjustments",
    "shortability_or_borrow_proxy",
    "paired_leg_accounting",
  ],
  candidatePairs: [
    ["MSFT", "GOOGL"],
    ["JPM", "BAC"],
    ["XOM", "CVX"],
    ["COST", "WMT"],
  ],
  entry: {
    rollingCorrelationDays: 60,
    minCorrelation: 0.7,
    spread: "log(stock_a)-beta*log(stock_b)",
    beta: "60d_regression_coefficient",
    entryZScoreAbs: 2.0,
    sizing: "beta_neutral",
  },
  exit: {
    targetZScore: 0,
    stopZScoreAbs: 3.5,
    timeStopTradingDays: 20,
    closeBothLegsTogether: true,
  },
} as const;
