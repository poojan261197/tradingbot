import "dotenv/config";
import {
  getDefaultUserTuningSettings,
  parseStoredUserTuningSettings,
  serializeUserTuningSettings,
} from "../tuning-config.ts";
import { initStorage, storage } from "../storage.ts";

function parseArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

function parseUserId(): number {
  const parsed = Number(parseArg("user") ?? process.env.TRADEBOT_ENGINE_USER_ID ?? 1);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

async function main(): Promise<void> {
  await initStorage();
  const userId = parseUserId();
  const existing = await storage.getUserTuningConfig(userId);
  const current = parseStoredUserTuningSettings(existing?.settingsJson) ?? getDefaultUserTuningSettings();
  const next = {
    ...current,
    raynerRsiPullbackEnabled: true,
    raynerRsiPullbackSymbols: "SPY,QQQ,IWM,SMH,XLF,XLK,XLV",
    raynerRsiPullbackRsiPeriod: 2,
    raynerRsiPullbackEntryRsi: 10,
    raynerRsiPullbackExitRsi: 70,
    raynerRsiPullbackMaxHoldDays: 10,
    raynerRsiPullbackMaxOpen: 2,
    raynerRsiPullbackMaxEntriesPerDay: 1,
    raynerRsiPullbackEntryWindowMinutes: 120,
    raynerRsiPullbackAllowOvernight: true,
    raynerRsiPullbackHardStopPct: 0.08,
  };

  await storage.saveUserTuningConfig(serializeUserTuningSettings(next), userId);
  console.log(`Applied strategy-lab RSI(2) pullback preset for user ${userId}`);
  console.table([{
    enabled: next.raynerRsiPullbackEnabled,
    symbols: next.raynerRsiPullbackSymbols,
    rsiPeriod: next.raynerRsiPullbackRsiPeriod,
    entryRsi: next.raynerRsiPullbackEntryRsi,
    exitRsi: next.raynerRsiPullbackExitRsi,
    maxHoldDays: next.raynerRsiPullbackMaxHoldDays,
    maxOpen: next.raynerRsiPullbackMaxOpen,
    maxEntriesPerDay: next.raynerRsiPullbackMaxEntriesPerDay,
    hardStopPct: next.raynerRsiPullbackHardStopPct,
  }]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
