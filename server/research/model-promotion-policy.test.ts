import { describe, expect, it } from "vitest";
import { canPromoteModelToLive, modelControlsLiveEntries } from "./model-promotion-policy";

describe("model promotion policy", () => {
  it("keeps logistic models out of live entry control unless explicitly promoted", () => {
    expect(modelControlsLiveEntries({ liveModel: "heuristic-v1", mlRole: "gate" })).toBe(false);
    expect(modelControlsLiveEntries({ liveModel: "logistic-v2", mlRole: "sizer" })).toBe(false);
    expect(modelControlsLiveEntries({ liveModel: "logistic-v2", mlRole: "gate" })).toBe(true);

    expect(
      canPromoteModelToLive({
        candidateModel: "logistic-v2",
        strategyStatus: "paper_candidate",
        validationPassed: true,
        explicitOperatorApproval: false,
      }),
    ).toEqual({
      allowed: false,
      reason: "Logistic model cannot control live entries without explicit operator approval.",
    });
  });

  it("requires validation gates and live_candidate status for logistic live promotion", () => {
    expect(
      canPromoteModelToLive({
        candidateModel: "logistic-v2",
        strategyStatus: "live_candidate",
        validationPassed: true,
        explicitOperatorApproval: true,
      }).allowed,
    ).toBe(true);
    expect(
      canPromoteModelToLive({
        candidateModel: "logistic-v2",
        strategyStatus: "live_candidate",
        validationPassed: false,
        explicitOperatorApproval: true,
      }).reason,
    ).toContain("validation gates");
  });
});
