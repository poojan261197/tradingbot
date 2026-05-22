#!/usr/bin/env tsx
/**
 * Run the safe daily research operations refresh and print the digest.
 *
 * Example:
 *   npm.cmd run research:daily-report
 */
import "dotenv/config";
import { storage } from "../storage";
import * as alpaca from "../alpaca-client";
import { runDailyResearchReport } from "../research/daily-report";

function parseArgs(argv: string[]): { userId: number; generatedAt?: string; orderFetchLimit?: number; skipOrderTelemetry: boolean; signalOutcomeBackfillLimit?: number } {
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
  const orderFetchLimitRaw = args.get("order-fetch-limit");
  const orderFetchLimit = orderFetchLimitRaw == null ? undefined : Number(orderFetchLimitRaw);
  if (orderFetchLimit != null && (!Number.isInteger(orderFetchLimit) || orderFetchLimit <= 0)) {
    throw new Error("--order-fetch-limit must be a positive integer.");
  }
  const signalOutcomeBackfillLimitRaw = args.get("signal-outcome-backfill-limit");
  const signalOutcomeBackfillLimit = signalOutcomeBackfillLimitRaw == null ? undefined : Number(signalOutcomeBackfillLimitRaw);
  if (signalOutcomeBackfillLimit != null && (!Number.isInteger(signalOutcomeBackfillLimit) || signalOutcomeBackfillLimit < 0)) {
    throw new Error("--signal-outcome-backfill-limit must be zero or a positive integer.");
  }
  return {
    userId,
    generatedAt: args.get("generated-at"),
    orderFetchLimit,
    signalOutcomeBackfillLimit,
    skipOrderTelemetry: args.get("skip-order-telemetry") === "true",
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await runDailyResearchReport(storage, args.userId, {
    generatedAt: args.generatedAt,
    orderFetchLimit: args.orderFetchLimit,
    fetchOrders: args.skipOrderTelemetry ? undefined : alpaca.getOrders,
    signalOutcomeBackfillLimit: args.signalOutcomeBackfillLimit,
  });
  const report = result.report;
  console.log(`Daily research report #${result.row.id} generated at ${report.generatedAt}.`);
  console.log(`Health: ${report.health}; active=${report.activePaperCandidates.length}; blockers=${report.blockers.length}; missing=${report.missingEvidence.length}.`);
  for (const step of report.steps) {
    console.log(`${step.name}: ${step.status} - ${step.message}`);
  }
  if (report.blockers.length) console.log(`Blockers: ${report.blockers.join("; ")}`);
  console.log(
    `Signal shadow: resolved=${report.signalShadow.totalResolved}; clear=${report.signalShadow.clearResolved}; correctRate=${
      report.signalShadow.correctRate == null ? "n/a" : `${(report.signalShadow.correctRate * 100).toFixed(2)}%`
    }; missed=${report.signalShadow.missedOpportunityCount}.`,
  );
  console.log(
    `Gate suggestions: sweeps=${report.gateRecommendations.createSweep}; relax=${report.gateRecommendations.testRelaxation}; keep=${report.gateRecommendations.keepGate}; moreData=${report.gateRecommendations.collectMoreData}.`,
  );
  console.log(
    `Shadow freshness: ${report.signalShadowFreshness.recommendation}; latest=${report.signalShadowFreshness.latestResolvedAt ?? "none"}; pendingSample=${report.signalShadowFreshness.pendingEligibleSample}.`,
  );
  if (report.candidatesNeedingMorePaperData.length) {
    console.log(`Needs paper data: ${report.candidatesNeedingMorePaperData.map((item) => `${item.strategy}#${item.activationId}`).join(", ")}`);
  }
}

main().catch((error) => {
  console.error("[research:daily-report]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
