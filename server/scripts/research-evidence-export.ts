#!/usr/bin/env tsx
/**
 * Export the latest research evidence bundle to JSON and Markdown.
 *
 * Example:
 *   npm.cmd run research:evidence-export
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { storage } from "../storage";
import {
  buildEvidenceExportBundle,
  renderEvidenceBundleJson,
  renderEvidenceBundleMarkdown,
} from "../research/evidence-export";

function readArg(argv: string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index >= 0) return argv[index + 1] ?? null;
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : null;
}

function safeTimestamp(iso: string): string {
  return iso.replace(/[:.]/g, "-");
}

async function main() {
  const argv = process.argv.slice(2);
  const userId = Number(readArg(argv, "--user-id") ?? "1");
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("--user-id must be a positive integer.");
  const outputDir = readArg(argv, "--out-dir") ?? "research-exports";
  const generatedAt = new Date().toISOString();
  const bundle = await buildEvidenceExportBundle(storage, userId, generatedAt);
  mkdirSync(outputDir, { recursive: true });
  const base = `research-evidence-${safeTimestamp(generatedAt)}`;
  const jsonPath = join(outputDir, `${base}.json`);
  const markdownPath = join(outputDir, `${base}.md`);
  writeFileSync(jsonPath, renderEvidenceBundleJson(bundle), "utf8");
  writeFileSync(markdownPath, renderEvidenceBundleMarkdown(bundle), "utf8");
  console.log(`Evidence bundle exported:`);
  console.log(`- ${jsonPath}`);
  console.log(`- ${markdownPath}`);
}

main().catch((error) => {
  console.error("[research:evidence-export]", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

