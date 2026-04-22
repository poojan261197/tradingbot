import { getCryptoRegimeSnapshot } from "./crypto-regime";
import { getMacroRegimeSnapshot } from "./macro-regime";
import type { MarketIntelligenceSnapshot } from "./market-intelligence-types";

export type {
  AdvisoryRegime,
  CryptoRegimeSnapshot,
  MacroRegimeSnapshot,
  MarketIntelligenceSnapshot,
} from "./market-intelligence-types";

export async function getMarketIntelligenceSnapshot(
  userId: number,
  options: { forceRefresh?: boolean } = {},
): Promise<MarketIntelligenceSnapshot> {
  const [macro, crypto] = await Promise.all([
    getMacroRegimeSnapshot(userId, options),
    getCryptoRegimeSnapshot(userId, options),
  ]);
  return { macro, crypto };
}
