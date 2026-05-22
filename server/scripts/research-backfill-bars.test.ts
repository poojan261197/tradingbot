import { describe, expect, it } from "vitest";
import { parseBackfillBarsArgs } from "./research-backfill-bars";

describe("research backfill bars CLI", () => {
  it("parses required arguments", () => {
    expect(
      parseBackfillBarsArgs([
        "--symbols",
        "AAPL,MSFT,NVDA",
        "--timeframe",
        "5Min",
        "--start",
        "2024-01-01",
        "--end",
        "2026-05-17",
        "--source",
        "alpaca",
        "--user-id",
        "7",
      ]),
    ).toMatchObject({
      userId: 7,
      symbols: ["AAPL", "MSFT", "NVDA"],
      timeframe: "5Min",
      start: "2024-01-01",
      end: "2026-05-17",
      source: "alpaca",
      failFast: false,
    });
  });

  it("rejects missing symbols and unsupported source", () => {
    expect(() => parseBackfillBarsArgs(["--start", "2024-01-01", "--end", "2024-01-02"]))
      .toThrow("Missing required --symbols");

    expect(() => parseBackfillBarsArgs([
      "--symbols",
      "AAPL",
      "--start",
      "2024-01-01",
      "--end",
      "2024-01-02",
      "--source",
      "polygon",
    ])).toThrow("Only --source alpaca");
  });
});
