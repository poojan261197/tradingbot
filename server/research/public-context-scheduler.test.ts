import { describe, expect, it } from "vitest";
import { readPublicContextSchedulerConfig } from "./public-context-scheduler";

describe("public context scheduler config", () => {
  it("is disabled by default and uses bounded defaults", () => {
    const config = readPublicContextSchedulerConfig({});
    expect(config).toMatchObject({ enabled: false, userId: 1, intervalMinutes: 1440, lookbackDays: 14 });
    expect(config.sources).toEqual(["sec", "alfred", "gdelt", "bls", "bea", "cftc"]);
  });

  it("normalizes configured sources and symbols", () => {
    const config = readPublicContextSchedulerConfig({ RESEARCH_PUBLIC_CONTEXT_SCHEDULER_ENABLED: "true",
      RESEARCH_PUBLIC_CONTEXT_INTERVAL_MINUTES: "30", RESEARCH_PUBLIC_CONTEXT_SOURCES: "sec,cftc,unknown",
      RESEARCH_PUBLIC_CONTEXT_SYMBOLS: "spy,qqq,SPY" });
    expect(config).toMatchObject({ enabled: true, intervalMinutes: 60, sources: ["sec", "cftc"], symbols: ["SPY", "QQQ"] });
  });
});
