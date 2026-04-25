import { clamp, fetchJsonWithTimeout, getCachedJson, isCacheFresh, round, setCachedJson } from "./external-data-cache";
import type { CryptoRegimeSnapshot } from "./market-intelligence-types";

const COINGECKO_BASE_URL = "https://api.coingecko.com/api/v3/global";
const CRYPTO_CACHE_TTL_MS = clampInt(process.env.CRYPTO_REGIME_CACHE_TTL_MINUTES, 30, 5, 24 * 60) * 60_000;
const COINGECKO_TIMEOUT_MS = clampInt(process.env.COINGECKO_TIMEOUT_MS, 4_000, 500, 30_000);
const COINGECKO_API_KEY = process.env.COINGECKO_API_KEY?.trim() ?? "";

interface CoinGeckoGlobalResponse {
  data?: {
    total_market_cap?: Record<string, number>;
    total_volume?: Record<string, number>;
    market_cap_change_percentage_24h_usd?: number;
    market_cap_percentage?: Record<string, number>;
  };
}

export async function getCryptoRegimeSnapshot(
  userId: number,
  options: { forceRefresh?: boolean } = {},
): Promise<CryptoRegimeSnapshot> {
  const cached = await getCachedJson<CryptoRegimeSnapshot>({
    userId,
    kind: "market_intelligence",
    provider: "coingecko",
    subjectKey: "crypto_regime",
  });
  if (!options.forceRefresh && cached && isCacheFresh(cached.expiresAt)) {
    return cached.data;
  }

  try {
    const headers: Record<string, string> = {
      accept: "application/json",
    };
    if (COINGECKO_API_KEY) {
      headers["x-cg-demo-api-key"] = COINGECKO_API_KEY;
    }
    const payload = await fetchJsonWithTimeout<CoinGeckoGlobalResponse>(COINGECKO_BASE_URL, {
      timeoutMs: COINGECKO_TIMEOUT_MS,
      headers,
    });
    const snapshot = buildCryptoSnapshot(payload);
    await setCachedJson({
      userId,
      kind: "market_intelligence",
      provider: "coingecko",
      subjectKey: "crypto_regime",
      payload: snapshot,
      ttlMs: CRYPTO_CACHE_TTL_MS,
      sourceVersion: "coingecko-global-v1",
    });
    return snapshot;
  } catch (error) {
    if (cached) return cached.data;
    const unavailable = buildUnavailableCryptoSnapshot(
      error instanceof Error ? error.message : String(error),
    );
    await setCachedJson({
      userId,
      kind: "market_intelligence",
      provider: "coingecko",
      subjectKey: "crypto_regime",
      payload: unavailable,
      ttlMs: Math.min(CRYPTO_CACHE_TTL_MS, 15 * 60_000),
      sourceVersion: "coingecko-global-v1",
      errorMessage: unavailable.error,
    });
    return unavailable;
  }
}

function buildCryptoSnapshot(payload: CoinGeckoGlobalResponse): CryptoRegimeSnapshot {
  const data = payload.data ?? {};
  const totalMarketCapUsd = numberOrNull(data.total_market_cap?.usd);
  const totalVolumeUsd = numberOrNull(data.total_volume?.usd);
  const marketCapChangePct24h = numberOrNull(data.market_cap_change_percentage_24h_usd);
  const bitcoinDominancePct = numberOrNull(data.market_cap_percentage?.btc);
  const ethereumDominancePct = numberOrNull(data.market_cap_percentage?.eth);
  const volumeToMarketCapPct =
    totalMarketCapUsd != null && totalMarketCapUsd > 0 && totalVolumeUsd != null
      ? (totalVolumeUsd / totalMarketCapUsd) * 100
      : null;

  let rawRisk = 0.5;
  if (marketCapChangePct24h != null) {
    rawRisk += marketCapChangePct24h <= -3 ? 0.22 : marketCapChangePct24h < 0 ? 0.1 : marketCapChangePct24h >= 3 ? -0.16 : -0.05;
  }
  if (bitcoinDominancePct != null) {
    rawRisk += bitcoinDominancePct >= 55 ? 0.12 : bitcoinDominancePct <= 45 ? -0.08 : 0;
  }
  if (volumeToMarketCapPct != null) {
    rawRisk += volumeToMarketCapPct < 3 ? 0.08 : volumeToMarketCapPct > 9 ? -0.04 : 0;
  }

  const riskScore = round(clamp(rawRisk, 0, 1));
  const regime = riskScore >= 0.67 ? "risk_off" : riskScore <= 0.38 ? "risk_on" : "neutral";
  const confidenceInputs = [
    totalMarketCapUsd,
    totalVolumeUsd,
    marketCapChangePct24h,
    bitcoinDominancePct,
  ].filter((value) => value != null).length;
  const confidence = round(confidenceInputs / 4, 3);
  const fetchedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + CRYPTO_CACHE_TTL_MS).toISOString();

  return {
    available: confidenceInputs >= 2,
    provider: "coingecko",
    regime,
    riskScore,
    confidence,
    totalMarketCapUsd: nullableRound(totalMarketCapUsd, 2),
    totalVolumeUsd: nullableRound(totalVolumeUsd, 2),
    marketCapChangePct24h: nullableRound(marketCapChangePct24h, 4),
    bitcoinDominancePct: nullableRound(bitcoinDominancePct, 4),
    ethereumDominancePct: nullableRound(ethereumDominancePct, 4),
    volumeToMarketCapPct: nullableRound(volumeToMarketCapPct, 4),
    summary: buildSummary(regime, riskScore, marketCapChangePct24h, bitcoinDominancePct, volumeToMarketCapPct),
    fetchedAt,
    expiresAt,
  };
}

function buildUnavailableCryptoSnapshot(error: string): CryptoRegimeSnapshot {
  const fetchedAt = new Date().toISOString();
  return {
    available: false,
    provider: "coingecko",
    regime: "unavailable",
    riskScore: 0.5,
    confidence: 0,
    totalMarketCapUsd: null,
    totalVolumeUsd: null,
    marketCapChangePct24h: null,
    bitcoinDominancePct: null,
    ethereumDominancePct: null,
    volumeToMarketCapPct: null,
    summary: "Crypto regime unavailable",
    fetchedAt,
    expiresAt: new Date(Date.now() + Math.min(CRYPTO_CACHE_TTL_MS, 15 * 60_000)).toISOString(),
    error,
  };
}

function buildSummary(
  regime: CryptoRegimeSnapshot["regime"],
  riskScore: number,
  marketCapChangePct24h: number | null,
  bitcoinDominancePct: number | null,
  volumeToMarketCapPct: number | null,
): string {
  const parts = [`${regime.replace("_", " ")} (${Math.round(riskScore * 100)} risk)`];
  if (marketCapChangePct24h != null) parts.push(`mcap 24h ${round(marketCapChangePct24h, 2)}%`);
  if (bitcoinDominancePct != null) parts.push(`BTC dom ${round(bitcoinDominancePct, 2)}%`);
  if (volumeToMarketCapPct != null) parts.push(`vol/mcap ${round(volumeToMarketCapPct, 2)}%`);
  return parts.join(" | ");
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nullableRound(value: number | null, digits = 4): number | null {
  return value == null ? null : round(value, digits);
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getCryptoRegimeFeatureValues(snapshot: CryptoRegimeSnapshot | null | undefined) {
  if (!snapshot?.available) {
    return {
      cryptoAvailable: 0,
      cryptoRiskScore: 0.5,
      cryptoRiskOff: 0,
      btcDominance: 0.5,
      cryptoMarketMomentum: 0,
      cryptoLiquidity: 0,
    };
  }
  return {
    cryptoAvailable: 1,
    cryptoRiskScore: snapshot.riskScore,
    cryptoRiskOff: snapshot.regime === "risk_off" ? 1 : 0,
    btcDominance: clamp((snapshot.bitcoinDominancePct ?? 50) / 100, 0, 1),
    cryptoMarketMomentum: clamp((snapshot.marketCapChangePct24h ?? 0) / 10, -1, 1),
    cryptoLiquidity: clamp((snapshot.volumeToMarketCapPct ?? 0) / 12, 0, 1),
  };
}
