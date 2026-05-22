/**
 * Run a bounded strategy/config sweep through walk-forward and tournament validation.
 *
 * Run:
 *   npm run research:sweep -- --strategy momentum --symbols AAPL,MSFT --start 2022-01-01 --end 2026-05-17
 */
import "dotenv/config";
import { fileURLToPath } from "url";
import path from "path";
import { initStorage, storage } from "../storage";
import { runStrategySweep, type SweepInput } from "../research/sweep-runner";
import type { BacktestStrategy } from "../backtest/types";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function parseGrid(raw: string | null): Record<string, unknown[]> | undefined {
  if (!raw) return undefined;
  const parsed = JSON.parse(raw) as Record<string, unknown[]>;
  return parsed;
}

export function parseSweepArgs(argv = process.argv.slice(2)): SweepInput {
  const strategy = readArg(argv, "--strategy") as BacktestStrategy | null;
  if (!strategy) throw new Error("Missing required --strategy.");
  const symbolsRaw = readArg(argv, "--symbols");
  if (!symbolsRaw) throw new Error("Missing required --symbols AAPL,MSFT.");
  const start = readArg(argv, "--start");
  const end = readArg(argv, "--end");
  if (!start || !end) throw new Error("Missing required --start and --end dates.");
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const maxVariantsRaw = readArg(argv, "--max-variants");
  const maxVariants = maxVariantsRaw == null ? undefined : Number(maxVariantsRaw);
  return {
    userId,
    strategy,
    symbols: symbolsRaw.split(",").map((symbol) => symbol.trim()).filter(Boolean),
    start,
    end,
    name: readArg(argv, "--name") ?? undefined,
    preset: (readArg(argv, "--preset") as SweepInput["preset"] | null) ?? undefined,
    grid: parseGrid(readArg(argv, "--grid")),
    maxVariants: maxVariants == null ? undefined : maxVariants,
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const input = parseSweepArgs(argv);
  await initStorage();
  const result = await runStrategySweep(storage, input);
  console.log(
    `Sweep #${result.sweepRun.id} ${result.sweepRun.status}: ` +
    `${result.sweepRun.completedVariants}/${result.sweepRun.totalVariants} variants completed`,
  );
  for (const variant of result.variants.slice(0, 10)) {
    console.log(
      [
        `#${variant.variantIndex}`,
        variant.promotionDecision.padEnd(18),
        `rank=${variant.rank ?? "--"}`,
        variant.errorMessage ? `error=${variant.errorMessage}` : "",
      ].filter(Boolean).join(" | "),
    );
  }
}

const scriptPath = path.resolve(fileURLToPath(import.meta.url));
const invokedPath =
  process.env.npm_lifecycle_event === "research:sweep" ||
  process.argv.slice(1).some((arg) => path.resolve(arg) === scriptPath);
if (invokedPath) {
  const keepAlive = setInterval(() => undefined, 1_000);
  void main()
    .catch((error) => {
      console.error("[research:sweep]", error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    })
    .finally(() => {
      clearInterval(keepAlive);
    });
}
