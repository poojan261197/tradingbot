#!/usr/bin/env tsx
/**
 * Build a read-only shadow outcome report for blocked/candidate/executed/filtered signals.
 *
 * Example:
 *   npm.cmd run research:signal-shadow -- --limit 2500 --backfill-limit 500
 */
import "dotenv/config";
import { storage } from "../storage";
import { labelPendingSignalOutcomes } from "../ml/signal-learning";
import { buildSignalShadowReport } from "../ml/signal-shadow-report";

interface Args {
  userId: number;
  limit: number;
  backfillLimit: number;
  statuses: string[];
  strategies: string[];
  actionableOnly: boolean;
}

function parseArgs(argv: string[]): Args {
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
  const userId = parsePositiveInt(args.get("user-id") ?? "1", "--user-id");
  const limit = parsePositiveInt(args.get("limit") ?? "2500", "--limit");
  const backfillLimit = parseNonNegativeInt(args.get("backfill-limit") ?? "0", "--backfill-limit");
  return {
    userId,
    limit,
    backfillLimit,
    statuses: splitCsv(args.get("statuses") ?? "execution_blocked,candidate,executed,filtered"),
    strategies: splitCsv(args.get("strategies") ?? ""),
    actionableOnly: args.get("actionable-only") !== "false",
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.backfillLimit > 0) {
    const backfill = await labelPendingSignalOutcomes(args.userId, {
      limit: args.backfillLimit,
      actionableOnly: args.actionableOnly,
      statuses: args.statuses,
      strategies: args.strategies,
    });
    console.log(`Backfilled outcomes: scanned=${backfill.scanned}; resolved=${backfill.resolved}.`);
  }

  const report = await buildSignalShadowReport(storage, args.userId, {
    limit: args.limit,
    statuses: args.statuses,
    strategies: args.strategies,
    actionableOnly: args.actionableOnly,
  });

  console.log(`Signal shadow report generated at ${report.generatedAt}.`);
  console.log(
    `Resolved=${report.totalResolved}; clear=${report.clearResolved}; neutral=${report.neutralResolved}; correctRate=${formatPct(report.overall.correctRate)}.`,
  );
  console.log("By strategy:");
  for (const bucket of report.byStrategy.slice(0, 10)) {
    console.log(`- ${bucket.key}: total=${bucket.total}; clear=${bucket.clear}; correctRate=${formatPct(bucket.correctRate)}; avgReturn=${formatPct(bucket.avgDirectionalReturnPct)}`);
  }
  if (report.topBlockReasons.length) {
    console.log("Top block reasons:");
    for (const reason of report.topBlockReasons.slice(0, 8)) {
      console.log(`- ${reason.reason}: total=${reason.total}; correctRate=${formatPct(reason.correctRate)}`);
    }
  }
  if (report.topMissedOpportunities.length) {
    console.log("Top missed opportunities:");
    for (const signal of report.topMissedOpportunities.slice(0, 8)) {
      console.log(`- #${signal.signalId} ${signal.symbol} ${signal.strategy} ${signal.direction}: ${formatPct(signal.directionalReturnPct)} (${signal.normalizedReason})`);
    }
  }
}

function parsePositiveInt(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${label} must be a positive integer.`);
  return value;
}

function parseNonNegativeInt(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${label} must be zero or a positive integer.`);
  return value;
}

function splitCsv(raw: string): string[] {
  return raw.split(",").map((value) => value.trim()).filter(Boolean);
}

function formatPct(value: number | null): string {
  return value == null ? "n/a" : `${(value * 100).toFixed(2)}%`;
}

main().catch((error) => {
  console.error("[research:signal-shadow]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
