#!/usr/bin/env tsx
/**
 * Rebuild paper-calibrated execution cost profiles from closed paper trades.
 *
 * Example:
 *   npm.cmd run research:execution-costs
 */
import "dotenv/config";
import { storage } from "../storage";
import {
  executionCostReportForUi,
  readExecutionCostModelConfigFromEnv,
  rebuildPaperExecutionCostProfiles,
} from "../research/execution-cost-model";

function parseArgs(argv: string[]): { userId: number; generatedAt?: string } {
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
  return {
    userId,
    generatedAt: args.get("generated-at"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await rebuildPaperExecutionCostProfiles(storage, args.userId, {
    generatedAt: args.generatedAt,
  });
  const latestProfile = await storage.getLatestExecutionCostProfile(args.userId, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
  });
  const ui = executionCostReportForUi({
    config: readExecutionCostModelConfigFromEnv(),
    latestProfile,
  });

  console.log(
    `Execution costs rebuilt at ${report.generatedAt}: ${report.observations.length} observations, ${report.profiles.length} profiles.`,
  );
  if (latestProfile) {
    console.log(
      `Universe profile #${latestProfile.id}: n=${latestProfile.sampleSize}, avg=${latestProfile.avgSlippageBps.toFixed(2)} bps, p95=${(latestProfile.p95SlippageBps ?? 0).toFixed(2)} bps.`,
    );
  }
  if (ui.usingFallbackStaticCosts) {
    console.log(`Fallback static costs active: ${ui.fallbackReason}`);
  }
}

main().catch((error) => {
  console.error("[research:execution-costs]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
