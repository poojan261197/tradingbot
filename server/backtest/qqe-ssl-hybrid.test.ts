import { describe, expect, it } from "vitest";
import { shouldEnterQqeSslHybrid, shouldExitQqeSslHybrid } from "./qqe-ssl-hybrid";

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    qqe: { available: true, upSignal: true, downSignal: false },
    ssl: {
      available: true,
      baselineBias: "bullish",
      continuationBias: "bullish",
      riskLevel: "normal",
      falseBreakoutWarning: false,
      exitSignal: "none",
    },
    ...overrides,
  } as any;
}

describe("QQE MOD / SSL Hybrid research rules", () => {
  it("enters only on strict completed-bar bullish confluence", () => {
    expect(shouldEnterQqeSslHybrid(snapshot())).toBe(true);
    expect(shouldEnterQqeSslHybrid(snapshot({ ssl: { ...snapshot().ssl, riskLevel: "high" } }))).toBe(false);
    expect(shouldEnterQqeSslHybrid(snapshot({ qqe: { ...snapshot().qqe, upSignal: false } }))).toBe(false);
  });

  it("treats the SSL exit arrow and QQE down highlight as exits", () => {
    expect(shouldExitQqeSslHybrid(snapshot({ ssl: { ...snapshot().ssl, exitSignal: "exit_long" } }))).toBe(true);
    expect(shouldExitQqeSslHybrid(snapshot({ qqe: { ...snapshot().qqe, downSignal: true } }))).toBe(true);
    expect(shouldExitQqeSslHybrid(snapshot())).toBe(false);
  });
});
