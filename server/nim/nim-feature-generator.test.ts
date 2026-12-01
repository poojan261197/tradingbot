import { describe, expect, it } from "vitest";
import { isHistoricalNimReplayEnabled } from "./nim-feature-generator";

describe("historical NIM replay policy", () => {
  it("fails closed by default to prevent point-in-time leakage", () => {
    expect(isHistoricalNimReplayEnabled({})).toBe(false);
  });

  it("requires an explicit opt-in after provenance-aware data exists", () => {
    expect(isHistoricalNimReplayEnabled({ NIM_ALLOW_HISTORICAL_FEATURE_REPLAY: "true" })).toBe(true);
    expect(isHistoricalNimReplayEnabled({ NIM_ALLOW_HISTORICAL_FEATURE_REPLAY: "1" })).toBe(true);
    expect(isHistoricalNimReplayEnabled({ NIM_ALLOW_HISTORICAL_FEATURE_REPLAY: "false" })).toBe(false);
  });
});
