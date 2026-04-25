import type { MlRuntimeConfigRow, ShadowEvaluationRow } from "@shared/schema";

export interface ShadowPromotionGate {
  sufficientResolved: boolean;
  logisticWinsDisagreements: boolean;
  logisticSkipAccuracyMet: boolean;
  canPromote: boolean;
  blockerReason: string | null;
}

export interface ShadowSummary {
  liveModel: string;
  shadowModel: string | null;
  shadowModeEnabled: boolean;
  promotedAt: string | null;
  resolvedTrades: {
    total: number;
    agreements: number;
    disagreements: number;
    disagreementEdge: number | null;
    skipDecisionCount: number;
    skipAccuracy: number | null;
    heuristicWinRate: number | null;
    logisticWinRate: number | null;
    heuristicOnlyWins: number;
    logisticOnlyWins: number;
  };
  signalAgreement: {
    total: number;
    agreementRate: number | null;
    disagreementRate: number | null;
  };
  totalEvaluations: number;
  resolvedEvaluations: number;
  agreementRate: number | null;
  disagreementCount: number;
  disagreementResolvedCount: number;
  disagreementWinRate: number | null;
  heuristicRealizedWinRate: number | null;
  logisticRealizedWinRate: number | null;
  heuristicOnlyWins: number;
  logisticOnlyWins: number;
  promotionGate: ShadowPromotionGate;
}

const MIN_RESOLVED_DISAGREEMENTS = 20;
const MIN_DISAGREEMENT_WIN_RATE = 0.55;
const MIN_SKIP_ACCURACY = 0.6;

export function summarizeShadowEvaluations(params: {
  resolvedTradeEvaluations: ShadowEvaluationRow[];
  signalEvaluations: ShadowEvaluationRow[];
  runtimeConfig: MlRuntimeConfigRow,
}): ShadowSummary {
  const { resolvedTradeEvaluations, signalEvaluations, runtimeConfig } = params;
  const resolved = resolvedTradeEvaluations.filter((row) => row.outcome === "win" || row.outcome === "loss");
  const resolvedAgreements = resolved.filter((row) => row.agreedOnDecision === 1);
  const resolvedDisagreements = resolved.filter((row) => row.agreedOnDecision !== 1);
  const signalAgreements = signalEvaluations.filter((row) => row.agreedOnDecision === 1);
  const signalDisagreements = signalEvaluations.filter((row) => row.agreedOnDecision !== 1);

  const heuristicTrades = resolved.filter((row) => row.heuristicDecision === "trade");
  const logisticTrades = resolved.filter((row) => row.logisticDecision === "trade");
  const heuristicOnlyResolved = resolvedDisagreements.filter(
    (row) => row.heuristicDecision === "trade" && row.logisticDecision === "skip",
  );
  const logisticOnlyResolved = resolvedDisagreements.filter(
    (row) => row.heuristicDecision === "skip" && row.logisticDecision === "trade",
  );

  const disagreementLogisticWins = resolvedDisagreements.filter((row) =>
    row.logisticDecision === "trade" ? row.outcome === "win" : row.outcome === "loss",
  ).length;
  const disagreementWinRate =
    resolvedDisagreements.length > 0
      ? round(disagreementLogisticWins / resolvedDisagreements.length, 4)
      : null;
  const logisticSkipAccuracy =
    heuristicOnlyResolved.length > 0
      ? round(heuristicOnlyResolved.filter((row) => row.outcome === "loss").length / heuristicOnlyResolved.length, 4)
      : null;

  const heuristicRealizedWinRate =
    heuristicTrades.length > 0
      ? round(heuristicTrades.filter((row) => row.outcome === "win").length / heuristicTrades.length, 4)
      : null;
  const logisticRealizedWinRate =
    logisticTrades.length > 0
      ? round(logisticTrades.filter((row) => row.outcome === "win").length / logisticTrades.length, 4)
      : null;

  const promotionGate: ShadowPromotionGate = {
    sufficientResolved: resolvedDisagreements.length >= MIN_RESOLVED_DISAGREEMENTS,
    logisticWinsDisagreements:
      disagreementWinRate != null && disagreementWinRate > MIN_DISAGREEMENT_WIN_RATE,
    logisticSkipAccuracyMet:
      logisticSkipAccuracy != null && logisticSkipAccuracy >= MIN_SKIP_ACCURACY,
    canPromote: false,
    blockerReason: null,
  };
  promotionGate.canPromote =
    promotionGate.sufficientResolved &&
    promotionGate.logisticWinsDisagreements &&
    promotionGate.logisticSkipAccuracyMet;
  if (!promotionGate.sufficientResolved) {
    promotionGate.blockerReason = `Need ${MIN_RESOLVED_DISAGREEMENTS}+ resolved disagreements`;
  } else if (!promotionGate.logisticWinsDisagreements) {
    promotionGate.blockerReason = "Logistic disagreement edge has not cleared 55%";
  } else if (!promotionGate.logisticSkipAccuracyMet) {
    promotionGate.blockerReason = "Logistic skip accuracy is still below 60%";
  }

  return {
    liveModel: runtimeConfig.liveModel,
    shadowModel: runtimeConfig.shadowModel ?? null,
    shadowModeEnabled: runtimeConfig.shadowModeEnabled === 1,
    promotedAt: runtimeConfig.promotedAt ?? null,
    resolvedTrades: {
      total: resolved.length,
      agreements: resolvedAgreements.length,
      disagreements: resolvedDisagreements.length,
      disagreementEdge: disagreementWinRate,
      skipDecisionCount: heuristicOnlyResolved.length,
      skipAccuracy: logisticSkipAccuracy,
      heuristicWinRate: heuristicRealizedWinRate,
      logisticWinRate: logisticRealizedWinRate,
      heuristicOnlyWins: heuristicOnlyResolved.filter((row) => row.outcome === "win").length,
      logisticOnlyWins: logisticOnlyResolved.filter((row) => row.outcome === "win").length,
    },
    signalAgreement: {
      total: signalEvaluations.length,
      agreementRate:
        signalEvaluations.length > 0 ? round(signalAgreements.length / signalEvaluations.length, 4) : null,
      disagreementRate:
        signalEvaluations.length > 0 ? round(signalDisagreements.length / signalEvaluations.length, 4) : null,
    },
    totalEvaluations: signalEvaluations.length,
    resolvedEvaluations: resolved.length,
    agreementRate:
      signalEvaluations.length > 0 ? round(signalAgreements.length / signalEvaluations.length, 4) : null,
    disagreementCount: signalDisagreements.length,
    disagreementResolvedCount: resolvedDisagreements.length,
    disagreementWinRate,
    heuristicRealizedWinRate,
    logisticRealizedWinRate,
    heuristicOnlyWins: heuristicOnlyResolved.filter((row) => row.outcome === "win").length,
    logisticOnlyWins: logisticOnlyResolved.filter((row) => row.outcome === "win").length,
    promotionGate,
  };
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
