import type { MlRuntimeConfigRow } from "@shared/schema";
import type { PromotionStatus } from "./tournament";

export function modelControlsLiveEntries(config: Pick<MlRuntimeConfigRow, "liveModel" | "mlRole">): boolean {
  return config.liveModel.toLowerCase().startsWith("logistic") && config.mlRole === "gate";
}

export function canPromoteModelToLive(params: {
  candidateModel: string;
  strategyStatus: PromotionStatus;
  validationPassed: boolean;
  explicitOperatorApproval: boolean;
}): { allowed: boolean; reason: string } {
  if (!params.candidateModel.toLowerCase().startsWith("logistic")) {
    return { allowed: true, reason: "Non-logistic model follows standard promotion path." };
  }
  if (!params.explicitOperatorApproval) {
    return { allowed: false, reason: "Logistic model cannot control live entries without explicit operator approval." };
  }
  if (params.strategyStatus !== "live_candidate") {
    return { allowed: false, reason: `Strategy status must be live_candidate, received ${params.strategyStatus}.` };
  }
  if (!params.validationPassed) {
    return { allowed: false, reason: "Model promotion requires passing validation gates." };
  }
  return { allowed: true, reason: "Logistic model is eligible for live entry control after explicit approval and validation." };
}
