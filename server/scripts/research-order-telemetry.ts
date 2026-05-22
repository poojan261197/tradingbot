#!/usr/bin/env tsx
/**
 * Rebuild paper order telemetry from Alpaca's existing order history.
 *
 * Example:
 *   npm.cmd run research:order-telemetry -- --limit 100
 */
import "dotenv/config";
import * as alpaca from "../alpaca-client";
import { storage } from "../storage";
import { rebuildOrderTelemetryFromBroker } from "../research/order-telemetry";

export function parseOrderTelemetryArgs(argv = process.argv.slice(2)): { userId: number; limit: number } {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      args.set(key, next);
      index += 1;
    }
  }
  const userId = Number(args.get("user-id") ?? "1");
  const limit = Number(args.get("limit") ?? "100");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  if (!Number.isInteger(limit) || limit <= 0 || limit > 500) throw new Error("--limit must be 1..500.");
  return { userId, limit };
}

async function main() {
  const args = parseOrderTelemetryArgs();
  const report = await rebuildOrderTelemetryFromBroker(storage, args.userId, {
    fetchOrders: alpaca.getOrders,
    limit: args.limit,
  });
  console.log(
    `Order telemetry rebuilt: fetched=${report.fetchedOrders}, upserted=${report.upserted}, stored=${report.metrics.sampleSize}`,
  );
  console.log(
    `fill=${(report.metrics.fillRate * 100).toFixed(1)}%, reject=${(report.metrics.rejectRate * 100).toFixed(1)}%, partial=${(report.metrics.partialFillRate * 100).toFixed(1)}%, avg slip=${report.metrics.avgSlippageBps?.toFixed(2) ?? "--"} bps`,
  );
}

main().catch((error) => {
  console.error("[research:order-telemetry]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
