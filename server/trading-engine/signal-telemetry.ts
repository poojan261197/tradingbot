import type { MlRuntimeConfigRow } from "@shared/schema";
import type { MlFeatureVector } from "../ml/feature-engineering";
import type { KronosSnapshot } from "../ml/kronos-client";
import type { MlPrediction } from "../ml/predictor";
import type { SignalOpportunityShadowPrediction } from "../ml/signal-learning";
import type { StrategySignal } from "./strategy-signals";

export interface ShadowDecisionSnapshot {
  liveModel: string;
  livePrediction: MlPrediction;
  heuristicPrediction: MlPrediction;
  logisticPrediction: MlPrediction | null;
  opportunityPrediction: SignalOpportunityShadowPrediction | null;
  liveDecision: "trade" | "skip";
  heuristicDecision: "trade" | "skip";
  logisticDecision: "trade" | "skip" | "unknown";
  agreedOnDecision: boolean;
  kronos?: KronosSnapshot | null;
  bypassReason?: string;
}

export function buildMlTelemetryFields(prediction?: MlPrediction | null) {
  return {
    mlProbability: prediction?.probability ?? null,
    mlConfidence: prediction?.confidence ?? null,
    mlDecision: prediction?.decision ?? null,
    mlThreshold: prediction?.threshold ?? null,
    mlModel: prediction?.model ?? null,
  };
}

export function chooseLiveMlPrediction(
  activeModel: string,
  heuristicPrediction: MlPrediction,
  logisticPrediction: MlPrediction | null,
  marketRegime: { regime?: string | null } | null,
): ShadowDecisionSnapshot {
  const bypassLogisticForUncertainRegime =
    activeModel === "logistic-v1" && marketRegime?.regime === "uncertain";
  const livePrediction =
    activeModel.startsWith("logistic-") && logisticPrediction != null && !bypassLogisticForUncertainRegime
      ? logisticPrediction
      : heuristicPrediction;
  const heuristicDecision = toTradeDecision(heuristicPrediction);
  const logisticDecision = toTradeDecision(logisticPrediction);
  const liveDecision = toTradeDecision(livePrediction);
  return {
    liveModel: livePrediction.model,
    livePrediction,
    heuristicPrediction,
    logisticPrediction,
    opportunityPrediction: null,
    liveDecision: liveDecision === "unknown" ? "skip" : liveDecision,
    heuristicDecision: heuristicDecision === "unknown" ? "skip" : heuristicDecision,
    logisticDecision,
    agreedOnDecision:
      logisticDecision !== "unknown" && heuristicDecision !== "unknown"
        ? heuristicDecision === logisticDecision
        : false,
    bypassReason: bypassLogisticForUncertainRegime
      ? "Uncertain regime fallback to heuristic-v1"
      : undefined,
  };
}

export function resolveConfiguredLogisticModelVersion(runtimeConfig: MlRuntimeConfigRow): string | null {
  if (runtimeConfig.liveModel.startsWith("logistic-")) return runtimeConfig.liveModel;
  if (runtimeConfig.shadowModel?.startsWith("logistic-")) return runtimeConfig.shadowModel;
  return null;
}

export function serializeMlFeatures(features?: MlFeatureVector | null): string | null {
  if (!features) return null;
  try {
    return JSON.stringify(features);
  } catch {
    return null;
  }
}

export function buildSignalSnapshotFields(
  signal: Pick<StrategySignal, "direction" | "strength" | "mlPrediction">,
  status: "candidate" | "filtered" | "executed" | "execution_blocked",
) {
  const isFiltered = status === "filtered";
  return {
    direction: isFiltered ? ("neutral" as const) : signal.direction,
    strength: isFiltered ? 0 : signal.strength,
    rawDirection: signal.direction,
    rawStrength: signal.strength,
    status,
    ...buildMlTelemetryFields(signal.mlPrediction),
  };
}

export function buildSignalPersistenceMetadata(
  signal: Pick<StrategySignal, "symbol" | "baseSymbol" | "assetType" | "referencePrice" | "mlFeatures" | "auditMetadata">,
  shadowSnapshot?: ShadowDecisionSnapshot | null,
) {
  const kronos = shadowSnapshot?.kronos ?? null;
  const featureSnapshot = signal.auditMetadata
    ? { mlFeatures: signal.mlFeatures ?? null, strategyAudit: signal.auditMetadata, kronos }
    : signal.mlFeatures
      ? { ...signal.mlFeatures, kronos }
      : kronos
        ? { kronos }
        : null;
  return {
    baseSymbol: signal.baseSymbol ?? signal.symbol,
    assetType: signal.assetType ?? (signal.symbol.includes("/") ? "crypto" as const : "stock" as const),
    referencePrice: signal.referencePrice ?? null,
    featureSnapshotJson: featureSnapshot ? JSON.stringify(featureSnapshot) : null,
    shadowSnapshotJson: serializeShadowSnapshot(shadowSnapshot),
  };
}

function toTradeDecision(prediction: MlPrediction | null | undefined): "trade" | "skip" | "unknown" {
  if (!prediction) return "unknown";
  return prediction.decision === "allow" ? "trade" : "skip";
}

function serializeShadowSnapshot(snapshot?: ShadowDecisionSnapshot | null): string | null {
  if (!snapshot) return null;
  try {
    return JSON.stringify({
      liveModel: snapshot.liveModel,
      liveProbability: snapshot.livePrediction.probability,
      liveDecision: snapshot.liveDecision,
      heuristicProbability: snapshot.heuristicPrediction.probability,
      heuristicDecision: snapshot.heuristicDecision,
      logisticProbability: snapshot.logisticPrediction?.probability ?? null,
      logisticDecision: snapshot.logisticDecision === "unknown" ? null : snapshot.logisticDecision,
      agreedOnDecision: snapshot.agreedOnDecision,
      opportunityModel: snapshot.opportunityPrediction?.model ?? null,
      opportunityProbability: snapshot.opportunityPrediction?.probability ?? null,
      opportunityConfidence: snapshot.opportunityPrediction?.confidence ?? null,
      opportunityDecision: snapshot.opportunityPrediction?.decision ?? null,
      opportunityThreshold: snapshot.opportunityPrediction?.threshold ?? null,
      opportunitySummary: snapshot.opportunityPrediction?.summary ?? null,
      kronos: snapshot.kronos ?? null,
      bypassReason: snapshot.bypassReason,
    });
  } catch {
    return null;
  }
}
