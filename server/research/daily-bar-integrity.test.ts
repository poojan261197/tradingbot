import { describe, expect, it } from "vitest";
import { assessDailyBarContinuity, compareDailyCloses } from "./daily-bar-integrity";

describe("daily bar integrity", () => {
  it("flags long silent daily gaps while tolerating a few market holidays", () => {
    const report = assessDailyBarContinuity([
      { t: "2024-01-02T00:00:00.000Z" },
      { t: "2024-01-03T00:00:00.000Z" },
      { t: "2024-06-12T00:00:00.000Z" },
    ], "2024-01-01T00:00:00.000Z", "2024-06-14T23:59:59.999Z");
    expect(report.isContinuous).toBe(false);
    expect(report.longGaps).toHaveLength(1);
  });

  it("reports daily cross-source close divergences above the review threshold", () => {
    const comparison = compareDailyCloses(
      [{ t: "2024-01-02T00:00:00.000Z", c: 101 }],
      [{ t: "2024-01-02T00:00:00.000Z", c: 100 }],
    );
    expect(comparison.overlappingDays).toBe(1);
    expect(comparison.divergenceDays).toHaveLength(1);
  });
});
