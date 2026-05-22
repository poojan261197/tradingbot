#!/usr/bin/env tsx
/**
 * Run a paper-only portfolio allocation report for active research-approved candidates.
 *
 * Example:
 *   npm.cmd run research:portfolio-allocation -- --mode expectancy_weighted
 */
import "dotenv/config";
import { storage } from "../storage";
import {
  runPaperPortfolioAllocation,
  type PortfolioAllocationMode,
} from "../research/portfolio-allocation";

const MODES: PortfolioAllocationMode[] = [
  "equal_weight",
  "expectancy_weighted",
  "inverse_drawdown_weighted",
  "capped_kelly",
];

function parseArgs(argv: string[]): { userId: number; mode: PortfolioAllocationMode; generatedAt?: string } {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      args.set(key, next);
      index += 1;
    } else {
      args.set(key, "true");
    }
  }
  const userId = Number(args.get("user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const mode = (args.get("mode") ?? "equal_weight") as PortfolioAllocationMode;
  if (!MODES.includes(mode)) {
    throw new Error(`--mode must be one of: ${MODES.join(", ")}.`);
  }
  return {
    userId,
    mode,
    generatedAt: args.get("generated-at"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await runPaperPortfolioAllocation(storage, args.userId, {
    mode: args.mode,
    generatedAt: args.generatedAt,
  });
  const report = result.report;
  console.log(`Portfolio allocation #${result.row.id} generated at ${report.generatedAt}.`);
  console.log(`Decision: ${report.decision}; mode=${report.mode}; candidates=${report.candidates.length}.`);
  console.log(`Expected=${report.simulation.expectedExpectancy.toFixed(4)} drawdown=${(report.simulation.maxDrawdownPct * 100).toFixed(2)}%.`);
  if (report.failureReasons.length) {
    console.log(`Do not allocate because ${report.failureReasons.join("; ")}.`);
  }
  for (const weight of report.weights) {
    console.log(`${weight.strategy} activation #${weight.activationId}: ${(weight.weight * 100).toFixed(2)}%`);
  }
}

main().catch((error) => {
  console.error("[research:portfolio-allocation]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

