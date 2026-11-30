export interface PreLiveValidationChecklist {
  backtestMin100Trades: boolean;
  backtestProfitFactorAbove12: boolean;
  walkForwardEightToTenFolds: boolean;
  walkForwardProfitFactorAbove12: boolean;
  walkForwardMajorityProfitable: boolean;
  walkForwardDegradationAbove07: boolean;
  tournamentVsSpy: boolean;
  tournamentVsRandom: boolean;
  beatsBothBaselinesSharpe: boolean;
  regimeFilterConfirmed: boolean;
  positionSizingValidated: boolean;
  paperActivationConservative: boolean;
  nightlyEvaluatorMonitoring: boolean;
  autoPauseThresholdsSet: boolean;
  resultsDocumented: boolean;
  npmCheckPasses: boolean;
  npmTestPasses: boolean;
  npmBuildPasses: boolean;
}

export interface PreLiveValidationDecision {
  passed: boolean;
  missing: Array<keyof PreLiveValidationChecklist>;
  blockingReasons: string[];
}

export const PRELIVE_CHECKLIST_LABELS: Record<keyof PreLiveValidationChecklist, string> = {
  backtestMin100Trades: "Backtest run with minimum 100 trades",
  backtestProfitFactorAbove12: "Backtest profit factor > 1.2",
  walkForwardEightToTenFolds: "Walk-forward run with 8-10 folds",
  walkForwardProfitFactorAbove12: "Walk-forward profit factor > 1.2",
  walkForwardMajorityProfitable: ">50% of walk-forward folds profitable",
  walkForwardDegradationAbove07: "Walk-forward degradation ratio > 0.7",
  tournamentVsSpy: "Tournament run vs SPY buy-and-hold",
  tournamentVsRandom: "Tournament run vs random entry",
  beatsBothBaselinesSharpe: "Strategy beats both baselines on Sharpe ratio",
  regimeFilterConfirmed: "Regime filter confirmed",
  positionSizingValidated: "Position sizing validated",
  paperActivationConservative: "Paper activation created with conservative sizing",
  nightlyEvaluatorMonitoring: "Nightly evaluator monitoring active",
  autoPauseThresholdsSet: "Auto-pause thresholds set",
  resultsDocumented: "Results documented in docs/strategy-validation-results.md",
  npmCheckPasses: "npm run check passes",
  npmTestPasses: "npm test passes",
  npmBuildPasses: "npm run build passes",
};

export function validatePreLiveChecklist(
  checklist: PreLiveValidationChecklist,
): PreLiveValidationDecision {
  const missing = (Object.keys(PRELIVE_CHECKLIST_LABELS) as Array<keyof PreLiveValidationChecklist>)
    .filter((key) => checklist[key] !== true);
  return {
    passed: missing.length === 0,
    missing,
    blockingReasons: missing.map((key) => PRELIVE_CHECKLIST_LABELS[key]),
  };
}
