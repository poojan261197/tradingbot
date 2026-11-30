import { describe, expect, it } from "vitest";
import {
  validatePreLiveChecklist,
  type PreLiveValidationChecklist,
} from "./prelive-checklist";

const complete: PreLiveValidationChecklist = {
  backtestMin100Trades: true,
  backtestProfitFactorAbove12: true,
  walkForwardEightToTenFolds: true,
  walkForwardProfitFactorAbove12: true,
  walkForwardMajorityProfitable: true,
  walkForwardDegradationAbove07: true,
  tournamentVsSpy: true,
  tournamentVsRandom: true,
  beatsBothBaselinesSharpe: true,
  regimeFilterConfirmed: true,
  positionSizingValidated: true,
  paperActivationConservative: true,
  nightlyEvaluatorMonitoring: true,
  autoPauseThresholdsSet: true,
  resultsDocumented: true,
  npmCheckPasses: true,
  npmTestPasses: true,
  npmBuildPasses: true,
};

describe("pre-live validation checklist", () => {
  it("passes only when every checklist item is true", () => {
    expect(validatePreLiveChecklist(complete)).toEqual({
      passed: true,
      missing: [],
      blockingReasons: [],
    });
  });

  it("lists every missing operational gate", () => {
    const decision = validatePreLiveChecklist({
      ...complete,
      walkForwardProfitFactorAbove12: false,
      regimeFilterConfirmed: false,
      npmBuildPasses: false,
    });

    expect(decision.passed).toBe(false);
    expect(decision.missing).toEqual([
      "walkForwardProfitFactorAbove12",
      "regimeFilterConfirmed",
      "npmBuildPasses",
    ]);
    expect(decision.blockingReasons.join(" ")).toContain("Regime filter confirmed");
  });
});
