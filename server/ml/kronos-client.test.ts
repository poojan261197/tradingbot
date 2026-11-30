import { afterEach, describe, expect, it, vi } from "vitest";
import {
  evaluateKronosResponse,
  requestKronosCheck,
  type KronosCheckResponse,
  type KronosConfig,
} from "./kronos-client";

const baseConfig: KronosConfig = {
  enabled: true,
  mode: "live_gate",
  failOpen: false,
  baseUrl: "http://127.0.0.1:8011",
  timeoutMs: 50,
  lookbackBars: 400,
  minLookbackBars: 120,
  intradayTimeframe: "5Min",
  intradayPredLen: 12,
  dailyTimeframe: "1Day",
  dailyPredLen: 5,
  sampleCount: 3,
  strongDisagreeEdgeAtr: -0.35,
  minAbsDisagreeReturnStock: 0.0015,
  minAbsDisagreeReturnCrypto: 0.0025,
  agreeRankMultiplier: 1.08,
  weakDisagreeRankMultiplier: 0.85,
};

function response(overrides: Partial<KronosCheckResponse>): KronosCheckResponse {
  return {
    ok: true,
    model: "test-kronos",
    tokenizer: "test-tokenizer",
    device: "test",
    timeframe: "5Min",
    predLen: 12,
    forecastReturnPct: 0.002,
    directionalReturnPct: 0.002,
    favorableExcursionPct: 0.003,
    adverseExcursionPct: -0.001,
    atrPct: 0.004,
    edgeAtr: 0.5,
    agreement: "agree",
    confidence: "medium",
    forecastBars: [],
    latencyMs: 10,
    ...overrides,
  };
}

describe("evaluateKronosResponse", () => {
  it("boosts ranking when Kronos agrees", () => {
    const result = evaluateKronosResponse(response({ agreement: "agree", directionalReturnPct: 0.004, edgeAtr: 1 }), "stock", baseConfig);

    expect(result.allowed).toBe(true);
    expect(result.rankMultiplier).toBe(1.08);
    expect(result.snapshot.gateAction).toBe("rank_boost");
  });

  it("blocks bullish strong disagreement", () => {
    const result = evaluateKronosResponse(
      response({ agreement: "disagree", directionalReturnPct: -0.004, edgeAtr: -1 }),
      "stock",
      baseConfig,
    );

    expect(result.allowed).toBe(false);
    expect(result.snapshot.gateAction).toBe("block");
  });

  it("blocks bearish strong disagreement", () => {
    const result = evaluateKronosResponse(
      response({ agreement: "disagree", forecastReturnPct: 0.006, directionalReturnPct: -0.006, edgeAtr: -1.5 }),
      "stock",
      baseConfig,
    );

    expect(result.allowed).toBe(false);
    expect(result.snapshot.reason).toContain("blocked");
  });

  it("penalizes weak disagreement without blocking", () => {
    const result = evaluateKronosResponse(
      response({ agreement: "disagree", directionalReturnPct: -0.001, edgeAtr: -0.2 }),
      "stock",
      baseConfig,
    );

    expect(result.allowed).toBe(true);
    expect(result.rankMultiplier).toBe(0.85);
    expect(result.snapshot.gateAction).toBe("rank_penalty");
  });

  it("allows neutral forecast without rank change", () => {
    const result = evaluateKronosResponse(response({ agreement: "neutral", directionalReturnPct: 0, edgeAtr: 0 }), "stock", baseConfig);

    expect(result.allowed).toBe(true);
    expect(result.rankMultiplier).toBe(1);
    expect(result.snapshot.gateAction).toBe("allow");
  });
});

describe("requestKronosCheck", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fails malformed sidecar responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ ok: true, agreement: "maybe" }),
      })),
    );

    await expect(
      requestKronosCheck(
        {
          symbol: "SPY",
          assetType: "stock",
          timeframe: "5Min",
          signalDirection: "bullish",
          referencePrice: 100,
          predLen: 12,
          sampleCount: 1,
          bars: [
            { t: "2026-01-01T10:00:00Z", o: 100, h: 101, l: 99, c: 100, v: 1000 },
            { t: "2026-01-01T10:05:00Z", o: 100, h: 101, l: 99, c: 100, v: 1000 },
          ],
        },
        baseConfig,
      ),
    ).rejects.toThrow(/agreement/i);
  });
});
