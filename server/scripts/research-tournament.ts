/**
 * Rank an existing completed backtest/walk-forward run through the research tournament.
 *
 * Run:
 *   npm run research:tournament -- --run-id 52
 */
import "dotenv/config";
import { initStorage, storage } from "../storage";
import { runTournamentFromBacktestRun } from "../research/tournament-runner";

function readArg(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1] ?? null;
  const inline = process.argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function readBooleanArg(name: string, fallback: boolean): boolean {
  const raw = readArg(name);
  if (raw == null) return fallback;
  return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}

async function main(): Promise<void> {
  const runIdRaw = readArg("--run-id");
  const runId = Number(runIdRaw);
  if (!Number.isInteger(runId) || runId <= 0) {
    throw new Error("Missing required --run-id <completed backtest/walk-forward run id>.");
  }
  const userId = Number(readArg("--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("--user-id must be a positive integer when provided.");
  }

  await initStorage();
  const result = await runTournamentFromBacktestRun(storage, userId, {
    runId,
    name: readArg("--name") ?? undefined,
    persistExperiments: readBooleanArg("--persist-experiments", true),
  });

  console.log(`Tournament #${result.tournamentRunId} from ${result.sourceRun.kind} #${result.sourceRun.id}`);
  console.log(`Generated: ${result.report.generatedAt}`);
  console.log("");
  for (const entry of result.report.entries) {
    console.log(
      [
        entry.promotionStatus.padEnd(20),
        entry.strategy.padEnd(16),
        `rank=${entry.rankScore.toFixed(4)}`,
        `trades=${entry.totalTrades}`,
        `win=${(entry.winRate * 100).toFixed(1)}%`,
        `pf=${entry.profitFactor.toFixed(2)}`,
        `exp=${entry.expectancy.toFixed(2)}`,
        `folds=${entry.positiveWalkForwardFolds}/${entry.totalWalkForwardFolds}`,
      ].join(" | "),
    );
    console.log(`  ${entry.decision}`);
  }
}

main().catch((error) => {
  console.error("[research:tournament]", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
