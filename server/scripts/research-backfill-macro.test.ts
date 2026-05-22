import { describe, expect, it } from "vitest";
import { parseBackfillMacroArgs } from "./research-backfill-macro";

describe("research macro backfill CLI", () => {
  it("parses required arguments", () => {
    expect(
      parseBackfillMacroArgs([
        "--start",
        "2020-01-01",
        "--end",
        "2026-05-17",
        "--source",
        "fred",
        "--user-id",
        "3",
      ]),
    ).toEqual({
      userId: 3,
      start: "2020-01-01",
      end: "2026-05-17",
      source: "fred",
    });
  });

  it("rejects missing dates and unsupported sources", () => {
    expect(() => parseBackfillMacroArgs(["--start", "2020-01-01"]))
      .toThrow("Missing required --start and --end");

    expect(() => parseBackfillMacroArgs([
      "--start",
      "2020-01-01",
      "--end",
      "2026-05-17",
      "--source",
      "manual",
    ])).toThrow("Only --source fred");
  });
});
