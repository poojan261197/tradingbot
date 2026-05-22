#!/usr/bin/env tsx
/**
 * Dry-run or apply research artifact retention cleanup.
 *
 * Examples:
 *   npm.cmd run research:cleanup -- --dry-run
 *   npm.cmd run research:cleanup -- --apply
 */
import "dotenv/config";
import { storage } from "../storage";
import { runResearchCleanup } from "../research/cleanup";

function hasArg(argv: string[], name: string): boolean {
  return argv.includes(name);
}

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

async function main() {
  const argv = process.argv.slice(2);
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const apply = hasArg(argv, "--apply");
  const dryRun = !apply || hasArg(argv, "--dry-run");
  const archive = !hasArg(argv, "--no-archive");
  const report = await runResearchCleanup(storage, userId, {
    apply,
    dryRun,
    archive,
    policy: {
      archiveDir: readArg(argv, "--archive-dir") ?? undefined,
      exportDir: readArg(argv, "--export-dir") ?? undefined,
    },
  });
  console.log(JSON.stringify({ ok: true, report }, null, 2));
}

main().catch((error) => {
  console.error("[research:cleanup]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
