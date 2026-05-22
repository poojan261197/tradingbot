import { describe, expect, it } from "vitest";
import { parseSweepArgs } from "./research-sweep";

describe("research sweep CLI", () => {
  it("parses sweep arguments", () => {
    expect(
      parseSweepArgs([
        "--strategy",
        "momentum",
        "--symbols",
        "AAPL,MSFT",
        "--start",
        "2022-01-01",
        "--end",
        "2026-05-17",
        "--grid",
        "{\"minSignalStrength\":[0.45]}",
        "--max-variants",
        "4",
      ]),
    ).toMatchObject({
      strategy: "momentum",
      symbols: ["AAPL", "MSFT"],
      start: "2022-01-01",
      end: "2026-05-17",
      maxVariants: 4,
      grid: { minSignalStrength: [0.45] },
    });
  });

  it("rejects missing required arguments", () => {
    expect(() => parseSweepArgs(["--strategy", "momentum"])).toThrow("Missing required --symbols");
  });
});
