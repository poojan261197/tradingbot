export type AdvisoryRegime = "risk_on" | "neutral" | "risk_off" | "unavailable";

export interface MacroRegimeSnapshot {
  available: boolean;
  provider: "fred";
  regime: AdvisoryRegime;
  riskScore: number;
  confidence: number;
  tenYearYield: number | null;
  twoYearYield: number | null;
  yieldCurveSpread: number | null;
  fedFundsRate: number | null;
  cpiYoY: number | null;
  unemploymentRate: number | null;
  summary: string;
  fetchedAt: string;
  expiresAt: string;
  error?: string;
}

export interface CryptoRegimeSnapshot {
  available: boolean;
  provider: "coingecko";
  regime: AdvisoryRegime;
  riskScore: number;
  confidence: number;
  totalMarketCapUsd: number | null;
  totalVolumeUsd: number | null;
  marketCapChangePct24h: number | null;
  bitcoinDominancePct: number | null;
  ethereumDominancePct: number | null;
  volumeToMarketCapPct: number | null;
  summary: string;
  fetchedAt: string;
  expiresAt: string;
  error?: string;
}

export interface MarketIntelligenceSnapshot {
  macro: MacroRegimeSnapshot;
  crypto: CryptoRegimeSnapshot;
}
