#!/usr/bin/env tsx
/**
 * Compare latest research evidence against the previous persisted snapshot.
 *
 * Example:
 *   npm.cmd run research:evidence-diff
 */
import "dotenv/config";
import { storage } from "../storage";
import {
  buildCandidateLeaderboard,
  buildEvidenceDiffReport,
} from "../research/evidence-diff";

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
  const diff = await buildEvidenceDiffReport(storage, userId);
  const leaderboard = await buildCandidateLeaderboard(storage, userId);
  console.log(JSON.stringify({ ok: true, diff, leaderboard }, null, 2));
}

main().catch((error) => {
  console.error("[research:evidence-diff]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
