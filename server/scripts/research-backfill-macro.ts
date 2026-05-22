/**
 * Backfill FRED macro snapshots into the source-aware research event layer.
 *
 * Run:
 *   npm run research:backfill-macro -- --start 2020-01-01 --end 2026-05-17 --source fred
 */
import "dotenv/config";
import { fileURLToPath } from "url";
import { initStorage, storage } from "../storage";
import { backfillFredMacroSnapshots, type BackfillMacroInput } from "../research/macro-backfill";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

export function parseBackfillMacroArgs(argv = process.argv.slice(2)): BackfillMacroInput {
  const start = readArg(argv, "--start");
  const end = readArg(argv, "--end");
  if (!start || !end) {
    throw new Error("Missing required --start and --end dates.");
  }

  const source = readArg(argv, "--source") ?? "fred";
  if (source !== "fred") {
    throw new Error("Only --source fred is supported for this macro backfill command.");
  }

  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("--user-id must be a positive integer.");
  }

  return {
    userId,
    start,
    end,
    source,
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const input = parseBackfillMacroArgs(argv);
  await initStorage();
  const report = await backfillFredMacroSnapshots(storage, input);

  console.log(
    `FRED macro backfill complete: observations=${report.observationsFetched} ` +
    `snapshots=${report.snapshotsBuilt} upserted=${report.upserted}`,
  );
  console.log(`Range: ${report.startIso} to ${report.endIso}`);
  console.log(`Series: ${report.requestedSeries.join(", ")}`);
}

const invokedPath = process.argv[1] ? fileURLToPath(import.meta.url) === process.argv[1] : false;
if (invokedPath) {
  main().catch((error) => {
    console.error("[research:backfill-macro]", error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
