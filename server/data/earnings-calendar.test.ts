import { describe, expect, it } from "vitest";
import {
  classifyEarningsGuidance,
  mapEarningsRecordsToResearchEvents,
  normalizeAlphaVantageEarnings,
} from "./earnings-calendar";

describe("earnings calendar normalization", () => {
  it("classifies guidance using the PEAD research rule", () => {
    expect(classifyEarningsGuidance({ nextQuarterGuidanceEps: 2.2, currentConsensus: 2.1 })).toBe("raised");
    expect(classifyEarningsGuidance({ nextQuarterGuidanceEps: 1.9, currentConsensus: 2.1 })).toBe("lowered");
    expect(classifyEarningsGuidance({ nextQuarterGuidanceEps: 2.02, currentConsensus: 2.1 })).toBe("maintained");
    expect(classifyEarningsGuidance({ nextQuarterGuidanceEps: null, currentConsensus: 2.1 })).toBe("unknown");
  });

  it("builds PEAD payload fields while marking missing guidance as ineligible", () => {
    const records = normalizeAlphaVantageEarnings("AAPL", [{
      fiscalDateEnding: "2025-12-31",
      reportedDate: "2026-01-25",
      reportedEPS: "2.18",
      estimatedEPS: "2.10",
    }]);
    const rows = mapEarningsRecordsToResearchEvents(1, records, "2026-01-26T00:00:00.000Z");
    const payload = JSON.parse(rows[0]!.payloadJson);

    expect(payload).toMatchObject({
      eventType: "earnings",
      event_type: "earnings",
      symbol: "AAPL",
      event_date: "2026-01-25",
      epsActual: 2.18,
      epsEstimate: 2.10,
      epsBeat: true,
      guidance: "unknown",
      peadEligible: false,
      data: {
        eps_actual: 2.18,
        eps_estimate: 2.10,
        eps_beat: true,
        revenue_actual: null,
        guidance: "unknown",
        gap_pct: null,
        pead_eligible: false,
      },
    });
  });
});
