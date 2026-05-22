#!/usr/bin/env tsx
/**
 * Generate a research-only live-readiness governance report.
 *
 * Example:
 *   npm.cmd run research:live-readiness
 */
import "dotenv/config";
import { storage } from "../storage";
import { runLiveReadinessReport } from "../research/live-readiness";

function parseArgs(argv: string[]): { userId: number; activationId?: number; generatedAt?: string } {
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
  const activationIdRaw = args.get("activation-id");
  const activationId = activationIdRaw == null ? undefined : Number(activationIdRaw);
  if (activationId != null && (!Number.isInteger(activationId) || activationId <= 0)) {
    throw new Error("--activation-id must be a positive integer when provided.");
  }
  return {
    userId,
    activationId,
    generatedAt: args.get("generated-at"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await runLiveReadinessReport(storage, args.userId, {
    activationId: args.activationId,
    generatedAt: args.generatedAt,
  });
  const report = result.report;
  console.log(`Live-readiness report #${result.row.id} generated at ${report.generatedAt}.`);
  console.log(`Status: ${report.status}; candidates=${report.candidates.length}; telemetry=${report.evidenceBundle.orderTelemetrySampleSize}.`);
  console.log(report.decision);
  if (report.blockingReasons.length) console.log(`Blocking: ${report.blockingReasons.join("; ")}`);
  if (report.missingEvidence.length) console.log(`Missing: ${report.missingEvidence.join("; ")}`);
}

main().catch((error) => {
  console.error("[research:live-readiness]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

