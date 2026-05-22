/**
 * Recover interrupted async strategy sweep runs after a restart.
 *
 * Run:
 *   npm.cmd run research:recover-sweeps
 */
import "dotenv/config";
import { fileURLToPath } from "url";
import path from "path";
import { initStorage, storage } from "../storage";
import {
  getSweepRecoveryConfig,
  parseSweepRecoveryMode,
  recoverStrategySweeps,
  type SweepRecoveryConfig,
} from "../research/sweep-recovery";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

export function parseRecoveryArgs(argv = process.argv.slice(2)): SweepRecoveryConfig {
  const base = getSweepRecoveryConfig();
  const mode = readArg(argv, "--mode");
  const staleRaw = readArg(argv, "--stale-after-minutes");
  const limitRaw = readArg(argv, "--limit");
  const staleAfterMinutes = staleRaw == null ? base.staleAfterMinutes : Number(staleRaw);
  const limit = limitRaw == null ? base.limit : Number(limitRaw);
  return {
    ...base,
    enabled: readArg(argv, "--disabled") === "1" ? false : base.enabled,
    mode: mode == null ? base.mode : parseSweepRecoveryMode(mode),
    staleAfterMinutes: Number.isFinite(staleAfterMinutes) ? Math.max(1, staleAfterMinutes) : base.staleAfterMinutes,
    limit: Number.isFinite(limit) ? Math.max(1, limit) : base.limit,
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const config = parseRecoveryArgs(argv);
  await initStorage();
  const report = await recoverStrategySweeps(storage, config);
  console.log(
    `Sweep recovery ${report.enabled ? "complete" : "disabled"}: ` +
    `inspected=${report.inspected} recovered=${report.recovered} ignored=${report.ignored} errors=${report.errors.length}`,
  );
  for (const decision of report.decisions) {
    console.log(
      `#${decision.sweepRunId} ${decision.previousStatus} -> ${decision.newStatus}: ${decision.reason}`,
    );
  }
  for (const error of report.errors) {
    console.log(`error${error.sweepRunId ? ` #${error.sweepRunId}` : ""}: ${error.message}`);
  }
}

const scriptPath = path.resolve(fileURLToPath(import.meta.url));
const invokedPath =
  process.env.npm_lifecycle_event === "research:recover-sweeps" ||
  process.argv.slice(1).some((arg) => path.resolve(arg) === scriptPath);
if (invokedPath) {
  const keepAlive = setInterval(() => undefined, 1_000);
  void main()
    .catch((error) => {
      console.error("[research:recover-sweeps]", error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    })
    .finally(() => {
      clearInterval(keepAlive);
    });
}
