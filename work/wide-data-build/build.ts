import { readFileSync } from "node:fs";
import { runWideUniverseBuild } from "../../server/research/wide-universe-build";

// Accept an aggregate preflight summary on stdin. The CLI has no acquisition transport.
async function main() {
  let summary: unknown;
  try {
    summary = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    summary = null;
  }
  const { decision } = await runWideUniverseBuild(summary);
  console.log(JSON.stringify(decision));
  process.exitCode = decision.allowed ? 0 : 1;
}

void main();
