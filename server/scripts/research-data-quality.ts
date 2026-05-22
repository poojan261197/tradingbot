#!/usr/bin/env tsx
/**
 * Run research data quality/freshness checks.
 *
 * Example:
 *   npm.cmd run research:data-quality -- --symbols AAPL,MSFT,NVDA,SPY --timeframe 5Min
 */
import "dotenv/config";
import { storage } from "../storage";
import { runDataQualityReport } from "../research/data-quality";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function readNumber(argv: string[], name: string): number | undefined {
  const raw = readArg(argv, name);
  if (raw == null) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${name} must be a positive number.`);
  return parsed;
}

function parseArgs(argv = process.argv.slice(2)) {
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const symbolsRaw = readArg(argv, "--symbols");
  return {
    userId,
    symbols: symbolsRaw?.split(",").map((symbol) => symbol.trim()).filter(Boolean),
    timeframe: readArg(argv, "--timeframe") ?? undefined,
    source: readArg(argv, "--source") ?? undefined,
    startIso: readArg(argv, "--start") ?? readArg(argv, "--start-iso") ?? undefined,
    endIso: readArg(argv, "--end") ?? readArg(argv, "--end-iso") ?? undefined,
    asOfIso: readArg(argv, "--as-of") ?? readArg(argv, "--as-of-iso") ?? undefined,
    maxBarStalenessMinutes: readNumber(argv, "--max-bar-staleness-minutes"),
    maxMacroStalenessDays: readNumber(argv, "--max-macro-staleness-days"),
    maxExecutionCostProfileAgeDays: readNumber(argv, "--max-execution-cost-profile-age-days"),
    maxOrderTelemetryAgeDays: readNumber(argv, "--max-order-telemetry-age-days"),
    maxPriceJumpPct: readNumber(argv, "--max-price-jump-pct"),
  };
}

async function main() {
  const args = parseArgs();
  const { userId, ...input } = args;
  const result = await runDataQualityReport(storage, userId, input);
  const report = result.report;
  console.log(`Data quality report #${result.row.id} generated at ${report.generatedAt}.`);
  console.log(`Status: ${report.status}; issues=${report.issues.length}; blockers=${report.blockingReasons.length}; warnings=${report.warningReasons.length}.`);
  if (report.blockingReasons.length) console.log(`Blocking: ${report.blockingReasons.join("; ")}`);
  if (report.warningReasons.length) console.log(`Warnings: ${report.warningReasons.slice(0, 5).join("; ")}`);
}

main().catch((error) => {
  console.error("[research:data-quality]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

