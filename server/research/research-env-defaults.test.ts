import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_RESEARCH_RETENTION_POLICY, readResearchRetentionPolicyFromEnv } from "./cleanup";
import { DEFAULT_LIVE_READINESS_GATES, readLiveReadinessGatesFromEnv } from "./live-readiness";
import { DEFAULT_PAPER_DRIFT_GATES, readPaperDriftGatesFromEnv } from "./paper-outcome-drift";

const names = [
  "LIVE_READINESS_MIN_PAPER_TRADES",
  "LIVE_READINESS_MIN_EXECUTION_COST_SAMPLES",
  "LIVE_READINESS_MIN_TELEMETRY_SAMPLES",
  "PAPER_VALIDATION_MIN_TRADES",
  "RESEARCH_RETENTION_DAILY_REPORTS_DAYS",
  "RESEARCH_RETENTION_KEEP_MINIMUM",
];
const original = new Map(names.map((name) => [name, process.env[name]]));

afterEach(() => {
  for (const name of names) {
    const value = original.get(name);
    if (value == null) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("research environment defaults", () => {
  it("keeps safety defaults when numeric variables are absent or blank", () => {
    for (const name of names) delete process.env[name];
    process.env.LIVE_READINESS_MIN_PAPER_TRADES = "   ";
    process.env.PAPER_VALIDATION_MIN_TRADES = "not-a-number";
    process.env.RESEARCH_RETENTION_KEEP_MINIMUM = "";

    expect(readLiveReadinessGatesFromEnv()).toMatchObject(DEFAULT_LIVE_READINESS_GATES);
    expect(readPaperDriftGatesFromEnv().minPaperTrades).toBe(DEFAULT_PAPER_DRIFT_GATES.minPaperTrades);
    expect(readResearchRetentionPolicyFromEnv()).toMatchObject(DEFAULT_RESEARCH_RETENTION_POLICY);
  });

  it("honors an explicit zero only when it is actually configured", () => {
    process.env.LIVE_READINESS_MIN_PAPER_TRADES = "0";
    process.env.PAPER_VALIDATION_MIN_TRADES = "0";
    process.env.RESEARCH_RETENTION_KEEP_MINIMUM = "0";
    expect(readLiveReadinessGatesFromEnv().minPaperTrades).toBe(0);
    expect(readPaperDriftGatesFromEnv().minPaperTrades).toBe(0);
    expect(readResearchRetentionPolicyFromEnv().keepMinimumPerType).toBe(0);
  });
});
