/**
 * Trigger the NIM-enriched backtest pipeline using the current .env preset.
 * Reads all BACKTEST_AUTO_* from .env — edit .env to change config.
 * Run with:  npx tsx server/scripts/trigger-nim-backtest.ts
 */
import "dotenv/config";
import { initStorage } from "../storage";
import { queueBacktestAutomation, getBacktestAutomationStatus } from "../backtest/auto-runner";

async function main(): Promise<void> {
  await initStorage();

  const config = {
    strategies: process.env.BACKTEST_AUTO_STRATEGIES,
    mlThreshold: process.env.BACKTEST_AUTO_ML_THRESHOLD,
    minSignalStrength: process.env.BACKTEST_AUTO_MIN_SIGNAL_STRENGTH,
    regimeTrends: process.env.BACKTEST_AUTO_ALLOWED_REGIME_TRENDS,
    useAtrExits: process.env.BACKTEST_AUTO_USE_ATR_EXITS,
    dataCollection: process.env.BACKTEST_AUTO_DATA_COLLECTION,
    prefetchNim: process.env.BACKTEST_AUTO_PREFETCH_NIM,
  };
  console.log("[nim-backtest] Launching pipeline with .env config:");
  Object.entries(config).forEach(([k, v]) => console.log(`  ${k}: ${v ?? "(default)"}`));

  const state = await queueBacktestAutomation({
    userId: 1,
    force: true,
    reason: "manual_trigger",
    log: (msg) => console.log(`[auto-runner] ${msg}`),
  });

  console.log(`[nim-backtest] Pipeline queued — run #${state.backtestRunId ?? "pending"}, step: ${state.currentStep}`);

  const poll = setInterval(() => {
    const s = getBacktestAutomationStatus();
    const step = s.currentStep ?? "?";
    const msg = (s.message ?? "").slice(0, 100);
    console.log(`[nim-backtest] ${step} | ${msg}`);

    if (!s.running) {
      clearInterval(poll);
      console.log("\n[nim-backtest] === PIPELINE COMPLETE ===");
      console.log("Status:", s.status);
      if (s.nimPrefetch) console.log("NIM pre-fetch:", `${s.nimPrefetch.prefetched}/${s.nimPrefetch.totalSymbols} prefetched, ${s.nimPrefetch.errors} errors`);
      if (s.training)   console.log("Training rows:", `${s.training.inserted} inserted, ${s.training.skipped} skipped`);
      if (s.retrain)    console.log("Retrain:", `sampleSize=${s.retrain.sampleSize}, AUC=${s.retrain.holdoutAuc?.toFixed(4) ?? "n/a"}, deploymentReady=${s.retrain.deploymentReady}`);
      if (s.promote)    console.log("Shadow promote:", s.promote.promoted ? `YES — ${s.promote.reason}` : `no — ${s.promote.reason}`);
      if (s.lastError)  { console.error("Pipeline error:", s.lastError); process.exit(1); }
      process.exit(0);
    }
  }, 10_000);
}

main().catch((err) => {
  console.error("[nim-backtest] Fatal:", err);
  process.exit(1);
});
