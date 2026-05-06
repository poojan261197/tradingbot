/**
 * One-shot script: initialises storage and triggers the auto backtest pipeline.
 * Run with:  npx tsx server/scripts/trigger-backtest.ts
 */
import "dotenv/config";
import { initStorage } from "../storage";
import { queueBacktestAutomation } from "../backtest/auto-runner";

async function main(): Promise<void> {
  await initStorage();
  console.log("[trigger-backtest] Storage ready. Queueing auto backtest pipeline (force=true)...");

  const state = await queueBacktestAutomation({
    userId: 1,
    force: true,
    reason: "manual_trigger_script",
    log: (msg: string) => console.log(`[auto-runner] ${msg}`),
  });

  console.log("[trigger-backtest] Pipeline queued:", {
    status: state.status,
    currentStep: state.currentStep,
    message: state.message,
    config: state.config
      ? `${state.config.symbols.length} symbols, ${state.config.startDate}..${state.config.endDate}, strategies: ${state.config.strategies.join(",")}`
      : null,
  });

  // Keep the process alive while the pipeline runs
  const poll = setInterval(async () => {
    const { getBacktestAutomationStatus } = await import("../backtest/auto-runner");
    const s = getBacktestAutomationStatus();
    console.log(`[trigger-backtest] step=${s.currentStep ?? "?"} | ${s.message ?? "..."}`);

    if (!s.running) {
      clearInterval(poll);
      console.log("[trigger-backtest] Pipeline finished:", s.status);
      if (s.nimPrefetch) {
        console.log(`  NIM pre-fetch: ${s.nimPrefetch.prefetched}/${s.nimPrefetch.totalSymbols} prefetched`);
      }
      if (s.training) {
        console.log(`  Training examples: ${s.training.inserted} inserted`);
      }
      if (s.retrain) {
        console.log(`  Logistic retrain: sampleSize=${s.retrain.sampleSize} AUC=${s.retrain.holdoutAuc?.toFixed(4) ?? "n/a"} deploymentReady=${s.retrain.deploymentReady}`);
      }
      if (s.promote) {
        console.log(`  Shadow promote: ${s.promote.promoted ? "YES" : "no"} — ${s.promote.reason}`);
      }
      if (s.lastError) {
        console.error(`  Error: ${s.lastError}`);
        process.exit(1);
      }
      process.exit(0);
    }
  }, 5_000);
}

main().catch((err) => {
  console.error("[trigger-backtest] Fatal:", err);
  process.exit(1);
});
