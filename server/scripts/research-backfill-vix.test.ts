import { describe, expect, it } from "vitest";
import { parseBackfillVixArgs } from "./research-backfill-vix";

describe("research VIX backfill CLI", () => {
  it("defaults to a 365-day lookback", () => {
    expect(parseBackfillVixArgs([], new Date("2026-06-13T12:00:00.000Z"))).toMatchObject({
      userId: 1,
      start: "2025-06-13",
      end: "2026-06-13",
      lookbackDays: 365,
    });
  });

  it("accepts explicit dates and user id", () => {
    expect(parseBackfillVixArgs([
      "--start",
      "2025-01-01",
      "--end",
      "2025-12-31",
      "--user-id",
      "7",
    ])).toMatchObject({
      userId: 7,
      start: "2025-01-01",
      end: "2025-12-31",
    });
  });
});
