#!/usr/bin/env tsx
/**
 * Read-only pre-restart reconciliation gate.
 *
 * Example:
 *   npm.cmd run ops:pre-restart-check
 */
import "dotenv/config";
import { getPositions } from "../alpaca-client";
import { buildPreRestartCheckReport } from "../ops/pre-restart-check";
import { storage } from "../storage";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function parseArgs(argv = process.argv.slice(2)) {
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("--user-id must be a positive integer.");
  }
  return {
    userId,
    json: argv.includes("--json"),
    logPath: readArg(argv, "--log-path") ?? undefined,
  };
}

async function main() {
  const args = parseArgs();
  const report = await buildPreRestartCheckReport(storage, {
    userId: args.userId,
    logPath: args.logPath,
    getBrokerPositions: getPositions,
  });

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Pre-restart check generated at ${report.generatedAt}`);
    console.log(`Status: ${report.status.toUpperCase()}`);
    console.log(`Recommendation: ${report.restartRecommendation}`);
    if (report.reasons.length) {
      console.log("Reasons:");
      for (const reason of report.reasons) console.log(`- ${reason}`);
    }
    if (report.operatorActions.length) {
      console.log("Operator actions:");
      for (const action of report.operatorActions) console.log(`- ${action}`);
    }
    if (report.brokerOnlyPositions.length) {
      console.log("Broker-only positions:");
      for (const position of report.brokerOnlyPositions) {
        console.log(`- ${position.symbol}: qty=${position.qty}, marketValue=${position.marketValue}`);
      }
    }
    if (report.acknowledgedExternalPositions.length) {
      console.log("Acknowledged unmanaged external positions (excluded from bot accounting):");
      for (const position of report.acknowledgedExternalPositions) {
        console.log(`- ${position.symbol}: qty=${position.qty}, marketValue=${position.marketValue}`);
      }
    }
    if (report.dbOnlyPositions.length) {
      console.log("DB-only positions:");
      for (const position of report.dbOnlyPositions) {
        console.log(`- ${position.symbol}: qty=${position.qty}, tradeIds=${position.tradeIds.join(",")}`);
      }
    }
  }

  process.exitCode = report.status === "fail" ? 2 : 0;
}

main().catch((error) => {
  console.error("[ops:pre-restart-check]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
