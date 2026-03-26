import type { MlRuntimeConfigRow, ShadowEvaluationRow } from "@shared/schema";

export interface ShadowPromotionGate {
  minimumEvaluationsMet: boolean;
  disagreementEdgeMet: boolean;
  realizedWinRateMet: boolean;
  canPromote: boolean;
}

export interface ShadowSummary {
  liveModel: string;
  shadowModel: string | null;
  shadowModeEnabled: boolean;
  promotedAt: string | null;
  totalEvaluations: number;
  resolvedEvaluations: number;
  agreementRate: number | null;
  agreementTradeCount: number;
  agreementResolvedCount: number;
  agreementWinRate: number | null;
  disagreementCount: number;
  disagreementResolvedCount: number;
  disagreementWinRate: number | null;
  heuristicTradeCount: number;
  logisticTradeCount: number;
  heuristicRealizedWinRate: number | null;
  logisticRealizedWinRate: number | null;
  heuristicOnlyWins: number;
  logisticOnlyWins: number;
  unresolvedLogisticOnlyCalls: number;
  promotionGate: ShadowPromotionGate;
}

const MIN_PROMOTION_EVALUATIONS = 20;
const MIN_DISAGREEMENT_WIN_RATE = 0.55;

export function summarizeShadowEvaluations(
  evaluations: ShadowEvaluationRow[],
  runtimeConfig: MlRuntimeConfigRow,
): ShadowSummary {
  const resolved = evaluations.filter((row) => row.outcome === "win" || row.outcome === "loss");
  const agreements = evaluations.filter((row) => row.agreedOnDecision === 1);
  const disagreements = evaluations.filter((row) => row.agreedOnDecision !== 1);
  const resolvedAgreements = agreements.filter((row) => row.outcome != null);
  const resolvedDisagreements = disagreements.filter((row) => row.outcome != null);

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

  const heuristicRealizedWinRate =
    heuristicTrades.length > 0
      ? round(heuristicTrades.filter((row) => row.outcome === "win").length / heuristicTrades.length, 4)
      : null;
  const logisticRealizedWinRate =
    logisticTrades.length > 0
      ? round(logisticTrades.filter((row) => row.outcome === "win").length / logisticTrades.length, 4)
      : null;

  const promotionGate: ShadowPromotionGate = {
    minimumEvaluationsMet: evaluations.length >= MIN_PROMOTION_EVALUATIONS,
    disagreementEdgeMet:
      disagreementWinRate != null && disagreementWinRate > MIN_DISAGREEMENT_WIN_RATE,
    realizedWinRateMet:
      logisticRealizedWinRate != null &&
      heuristicRealizedWinRate != null &&
      logisticRealizedWinRate >= heuristicRealizedWinRate,
    canPromote: false,
  };
  promotionGate.canPromote =
    promotionGate.minimumEvaluationsMet &&
    promotionGate.disagreementEdgeMet &&
    promotionGate.realizedWinRateMet;

  return {
    liveModel: runtimeConfig.liveModel,
    shadowModel: runtimeConfig.shadowModel ?? null,
    shadowModeEnabled: runtimeConfig.shadowModeEnabled === 1,
    promotedAt: runtimeConfig.promotedAt ?? null,
    totalEvaluations: evaluations.length,
    resolvedEvaluations: resolved.length,
    agreementRate:
      evaluations.length > 0 ? round(agreements.length / evaluations.length, 4) : null,
    agreementTradeCount: agreements.filter((row) => row.liveDecision === "trade").length,
    agreementResolvedCount: resolvedAgreements.length,
    agreementWinRate:
      resolvedAgreements.length > 0
        ? round(
            resolvedAgreements.filter((row) => row.outcome === "win").length /
              resolvedAgreements.length,
            4,
          )
        : null,
    disagreementCount: disagreements.length,
    disagreementResolvedCount: resolvedDisagreements.length,
    disagreementWinRate,
    heuristicTradeCount: heuristicTrades.length,
    logisticTradeCount: logisticTrades.length,
    heuristicRealizedWinRate,
    logisticRealizedWinRate,
    heuristicOnlyWins: heuristicOnlyResolved.filter((row) => row.outcome === "win").length,
    logisticOnlyWins: logisticOnlyResolved.filter((row) => row.outcome === "win").length,
    unresolvedLogisticOnlyCalls: disagreements.filter(
      (row) =>
        row.heuristicDecision === "skip" &&
        row.logisticDecision === "trade" &&
        row.outcome == null,
    ).length,
    promotionGate,
  };
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
