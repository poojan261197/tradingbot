export interface StrategyValidationChain {
  backtest: {
    totalTrades: number;
    winRate: number;
    profitFactor: number;
    maxDrawdown: number;
    avgTradeRR: number;
  };
  walkForward: {
    totalFolds: number;
    profitableFolds: number;
    aggregateProfitFactor: number;
    consistency: number;
    degradationRatio: number;
  };
  tournament: {
    rankVsBaseline: string;
    rankVsRandom: string;
    sharpeRatio: number;
  };
  paper: {
    paperProfitFactor: number;
    slippageVsExpected: number;
    drawdownVsExpected: number;
  };
}

export interface StrategyValidationChainDecision {
  passed: boolean;
  failureReasons: string[];
}

export const STRATEGY_VALIDATION_CHAIN_THRESHOLDS = {
  backtest: {
    minTotalTrades: 100,
    minWinRateExclusive: 0.45,
    minProfitFactorExclusive: 1.2,
    maxDrawdownExclusive: 0.25,
    minAvgTradeRRExclusive: 0.8,
  },
  walkForward: {
    minTotalFolds: 8,
    minProfitableFoldRatioExclusive: 0.5,
    minAggregateProfitFactorExclusive: 1.2,
    minDegradationRatioExclusive: 0.7,
  },
  tournament: {
    minSharpeRatioExclusive: 0.5,
  },
  paper: {
    minPaperProfitFactorExclusive: 1.0,
    maxDrawdownVsExpected: 2.0,
  },
} as const;

function finite(value: number): boolean {
  return Number.isFinite(value);
}

function beatsBaseline(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  if (/\b(fail|failed|lose|loses|lost|underperform|underperformed|worse)\b/.test(normalized)) return false;
  return /\b(beat|beats|beaten|outperform|outperforms|outperformed|ranked_above|above)\b/.test(normalized);
}

export function validateStrategyValidationChain(
  chain: StrategyValidationChain,
): StrategyValidationChainDecision {
  const failures: string[] = [];
  const thresholds = STRATEGY_VALIDATION_CHAIN_THRESHOLDS;

  if (!finite(chain.backtest.totalTrades) || chain.backtest.totalTrades < thresholds.backtest.minTotalTrades) {
    failures.push(`backtest totalTrades ${chain.backtest.totalTrades} < ${thresholds.backtest.minTotalTrades}`);
  }
  if (!finite(chain.backtest.winRate) || chain.backtest.winRate <= thresholds.backtest.minWinRateExclusive) {
    failures.push(`backtest winRate ${chain.backtest.winRate} <= ${thresholds.backtest.minWinRateExclusive}`);
  }
  if (!finite(chain.backtest.profitFactor) || chain.backtest.profitFactor <= thresholds.backtest.minProfitFactorExclusive) {
    failures.push(`backtest profitFactor ${chain.backtest.profitFactor} <= ${thresholds.backtest.minProfitFactorExclusive}`);
  }
  if (!finite(chain.backtest.maxDrawdown) || chain.backtest.maxDrawdown >= thresholds.backtest.maxDrawdownExclusive) {
    failures.push(`backtest maxDrawdown ${chain.backtest.maxDrawdown} >= ${thresholds.backtest.maxDrawdownExclusive}`);
  }
  if (!finite(chain.backtest.avgTradeRR) || chain.backtest.avgTradeRR <= thresholds.backtest.minAvgTradeRRExclusive) {
    failures.push(`backtest avgTradeRR ${chain.backtest.avgTradeRR} <= ${thresholds.backtest.minAvgTradeRRExclusive}`);
  }

  if (!finite(chain.walkForward.totalFolds) || chain.walkForward.totalFolds < thresholds.walkForward.minTotalFolds) {
    failures.push(`walkForward totalFolds ${chain.walkForward.totalFolds} < ${thresholds.walkForward.minTotalFolds}`);
  }
  const profitableFoldRatio = chain.walkForward.totalFolds > 0
    ? chain.walkForward.profitableFolds / chain.walkForward.totalFolds
    : 0;
  if (!finite(profitableFoldRatio) || profitableFoldRatio <= thresholds.walkForward.minProfitableFoldRatioExclusive) {
    failures.push(
      `walkForward profitable fold ratio ${profitableFoldRatio} <= ${thresholds.walkForward.minProfitableFoldRatioExclusive}`,
    );
  }
  if (
    !finite(chain.walkForward.aggregateProfitFactor) ||
    chain.walkForward.aggregateProfitFactor <= thresholds.walkForward.minAggregateProfitFactorExclusive
  ) {
    failures.push(
      `walkForward aggregateProfitFactor ${chain.walkForward.aggregateProfitFactor} <= ${thresholds.walkForward.minAggregateProfitFactorExclusive}`,
    );
  }
  if (!finite(chain.walkForward.consistency) || chain.walkForward.consistency < 0) {
    failures.push(`walkForward consistency ${chain.walkForward.consistency} must be a finite non-negative standard deviation`);
  }
  if (
    !finite(chain.walkForward.degradationRatio) ||
    chain.walkForward.degradationRatio <= thresholds.walkForward.minDegradationRatioExclusive
  ) {
    failures.push(
      `walkForward degradationRatio ${chain.walkForward.degradationRatio} <= ${thresholds.walkForward.minDegradationRatioExclusive}`,
    );
  }

  if (!beatsBaseline(chain.tournament.rankVsBaseline)) {
    failures.push(`tournament rankVsBaseline does not show risk-adjusted SPY outperformance: ${chain.tournament.rankVsBaseline}`);
  }
  if (!beatsBaseline(chain.tournament.rankVsRandom)) {
    failures.push(`tournament rankVsRandom does not show random-entry outperformance: ${chain.tournament.rankVsRandom}`);
  }
  if (!finite(chain.tournament.sharpeRatio) || chain.tournament.sharpeRatio <= thresholds.tournament.minSharpeRatioExclusive) {
    failures.push(`tournament sharpeRatio ${chain.tournament.sharpeRatio} <= ${thresholds.tournament.minSharpeRatioExclusive}`);
  }

  if (!finite(chain.paper.paperProfitFactor) || chain.paper.paperProfitFactor <= thresholds.paper.minPaperProfitFactorExclusive) {
    failures.push(`paper paperProfitFactor ${chain.paper.paperProfitFactor} <= ${thresholds.paper.minPaperProfitFactorExclusive}`);
  }
  if (!finite(chain.paper.slippageVsExpected)) {
    failures.push(`paper slippageVsExpected ${chain.paper.slippageVsExpected} must be finite`);
  }
  if (!finite(chain.paper.drawdownVsExpected) || chain.paper.drawdownVsExpected > thresholds.paper.maxDrawdownVsExpected) {
    failures.push(`paper drawdownVsExpected ${chain.paper.drawdownVsExpected} > ${thresholds.paper.maxDrawdownVsExpected}`);
  }

  return {
    passed: failures.length === 0,
    failureReasons: failures,
  };
}
