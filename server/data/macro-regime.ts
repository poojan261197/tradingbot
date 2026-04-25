import { clamp, fetchJsonWithTimeout, getCachedJson, isCacheFresh, round, setCachedJson } from "./external-data-cache";
import type { MacroRegimeSnapshot } from "./market-intelligence-types";

const FRED_BASE_URL = "https://api.stlouisfed.org/fred/series/observations";
const MACRO_CACHE_TTL_MS = clampInt(process.env.MACRO_REGIME_CACHE_TTL_MINUTES, 720, 15, 24 * 60) * 60_000;
const FRED_TIMEOUT_MS = clampInt(process.env.FRED_TIMEOUT_MS, 4_000, 500, 30_000);
const FRED_API_KEY = process.env.FRED_API_KEY?.trim() ?? "";

type FredSeriesId = "DGS10" | "DGS2" | "T10Y2Y" | "DFF" | "CPIAUCSL" | "UNRATE";

interface FredObservation {
  date: string;
  value: string;
}

interface FredObservationResponse {
  observations?: FredObservation[];
}

const SERIES: Record<FredSeriesId, string> = {
  DGS10: "10Y Treasury",
  DGS2: "2Y Treasury",
  T10Y2Y: "10Y-2Y spread",
  DFF: "Fed funds",
  CPIAUCSL: "CPI",
  UNRATE: "Unemployment",
};

export async function getMacroRegimeSnapshot(
  userId: number,
  options: { forceRefresh?: boolean } = {},
): Promise<MacroRegimeSnapshot> {
  const cached = await getCachedJson<MacroRegimeSnapshot>({
    userId,
    kind: "market_intelligence",
    provider: "fred",
    subjectKey: "macro_regime",
  });
  if (!options.forceRefresh && cached && isCacheFresh(cached.expiresAt)) {
    return cached.data;
  }

  if (!FRED_API_KEY) {
    const unavailable = buildUnavailableMacroSnapshot("FRED_API_KEY not configured");
    await setCachedJson({
      userId,
      kind: "market_intelligence",
      provider: "fred",
      subjectKey: "macro_regime",
      payload: unavailable,
      ttlMs: Math.min(MACRO_CACHE_TTL_MS, 60 * 60_000),
      sourceVersion: "fred-v1",
      errorMessage: unavailable.error,
    });
    return unavailable;
  }

  try {
    const [tenYear, twoYear, spread, fedFunds, cpi, unemployment] = await Promise.all([
      fetchFredSeries("DGS10", 5),
      fetchFredSeries("DGS2", 5),
      fetchFredSeries("T10Y2Y", 5),
      fetchFredSeries("DFF", 5),
      fetchFredSeries("CPIAUCSL", 18),
      fetchFredSeries("UNRATE", 6),
    ]);
    const snapshot = buildMacroSnapshot({
      tenYear,
      twoYear,
      spread,
      fedFunds,
      cpi,
      unemployment,
    });
    await setCachedJson({
      userId,
      kind: "market_intelligence",
      provider: "fred",
      subjectKey: "macro_regime",
      payload: snapshot,
      ttlMs: MACRO_CACHE_TTL_MS,
      sourceVersion: "fred-v1",
    });
    return snapshot;
  } catch (error) {
    if (cached) return cached.data;
    const unavailable = buildUnavailableMacroSnapshot(
      error instanceof Error ? error.message : String(error),
    );
    await setCachedJson({
      userId,
      kind: "market_intelligence",
      provider: "fred",
      subjectKey: "macro_regime",
      payload: unavailable,
      ttlMs: Math.min(MACRO_CACHE_TTL_MS, 30 * 60_000),
      sourceVersion: "fred-v1",
      errorMessage: unavailable.error,
    });
    return unavailable;
  }
}

async function fetchFredSeries(seriesId: FredSeriesId, limit: number): Promise<number[]> {
  const url = new URL(FRED_BASE_URL);
  url.searchParams.set("series_id", seriesId);
  url.searchParams.set("api_key", FRED_API_KEY);
  url.searchParams.set("file_type", "json");
  url.searchParams.set("sort_order", "desc");
  url.searchParams.set("limit", String(limit));
  const payload = await fetchJsonWithTimeout<FredObservationResponse>(url.toString(), {
    timeoutMs: FRED_TIMEOUT_MS,
  });
  const values = (payload.observations ?? [])
    .map((observation) => Number(observation.value))
    .filter((value) => Number.isFinite(value));
  if (values.length === 0) {
    throw new Error(`fred_empty_${seriesId}`);
  }
  return values;
}

function buildMacroSnapshot(params: {
  tenYear: number[];
  twoYear: number[];
  spread: number[];
  fedFunds: number[];
  cpi: number[];
  unemployment: number[];
}): MacroRegimeSnapshot {
  const tenYearYield = latest(params.tenYear);
  const twoYearYield = latest(params.twoYear);
  const yieldCurveSpread = latest(params.spread) ?? (
    tenYearYield != null && twoYearYield != null ? tenYearYield - twoYearYield : null
  );
  const fedFundsRate = latest(params.fedFunds);
  const cpiLatest = latest(params.cpi);
  const cpiYearAgo = params.cpi.length >= 13 ? params.cpi[12] : null;
  const cpiYoY =
    cpiLatest != null && cpiYearAgo != null && cpiYearAgo > 0
      ? ((cpiLatest - cpiYearAgo) / cpiYearAgo) * 100
      : null;
  const unemploymentRate = latest(params.unemployment);
  const unemploymentPrev = params.unemployment[1] ?? null;

  let rawRisk = 0;
  if (yieldCurveSpread != null) rawRisk += yieldCurveSpread < 0 ? 0.35 : yieldCurveSpread < 0.5 ? 0.15 : -0.05;
  if (fedFundsRate != null) rawRisk += fedFundsRate >= 5 ? 0.2 : fedFundsRate >= 4 ? 0.1 : 0;
  if (cpiYoY != null) rawRisk += cpiYoY >= 4 ? 0.2 : cpiYoY >= 3 ? 0.1 : cpiYoY < 2.5 ? -0.05 : 0;
  if (unemploymentRate != null && unemploymentPrev != null) {
    rawRisk += unemploymentRate - unemploymentPrev > 0.2 ? 0.15 : unemploymentRate - unemploymentPrev < -0.2 ? -0.05 : 0;
  }

  const riskScore = round(clamp(0.5 + rawRisk, 0, 1));
  const regime = riskScore >= 0.67 ? "risk_off" : riskScore <= 0.38 ? "risk_on" : "neutral";
  const confidenceInputs = [yieldCurveSpread, fedFundsRate, cpiYoY, unemploymentRate].filter((value) => value != null).length;
  const confidence = round(confidenceInputs / 4, 3);
  const fetchedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + MACRO_CACHE_TTL_MS).toISOString();

  return {
    available: confidenceInputs >= 2,
    provider: "fred",
    regime,
    riskScore,
    confidence,
    tenYearYield: nullableRound(tenYearYield),
    twoYearYield: nullableRound(twoYearYield),
    yieldCurveSpread: nullableRound(yieldCurveSpread),
    fedFundsRate: nullableRound(fedFundsRate),
    cpiYoY: nullableRound(cpiYoY),
    unemploymentRate: nullableRound(unemploymentRate),
    summary: buildSummary(regime, riskScore, yieldCurveSpread, fedFundsRate, cpiYoY),
    fetchedAt,
    expiresAt,
  };
}

function buildUnavailableMacroSnapshot(error: string): MacroRegimeSnapshot {
  const fetchedAt = new Date().toISOString();
  return {
    available: false,
    provider: "fred",
    regime: "unavailable",
    riskScore: 0.5,
    confidence: 0,
    tenYearYield: null,
    twoYearYield: null,
    yieldCurveSpread: null,
    fedFundsRate: null,
    cpiYoY: null,
    unemploymentRate: null,
    summary: "Macro regime unavailable",
    fetchedAt,
    expiresAt: new Date(Date.now() + Math.min(MACRO_CACHE_TTL_MS, 60 * 60_000)).toISOString(),
    error,
  };
}

function buildSummary(
  regime: MacroRegimeSnapshot["regime"],
  riskScore: number,
  spread: number | null,
  fedFunds: number | null,
  cpiYoY: number | null,
): string {
  const parts = [`${regime.replace("_", " ")} (${Math.round(riskScore * 100)} risk)`];
  if (spread != null) parts.push(`10Y-2Y ${round(spread, 2)}%`);
  if (fedFunds != null) parts.push(`Fed funds ${round(fedFunds, 2)}%`);
  if (cpiYoY != null) parts.push(`CPI YoY ${round(cpiYoY, 2)}%`);
  return parts.join(" | ");
}

function latest(values: number[]): number | null {
  return values.find((value) => Number.isFinite(value)) ?? null;
}

function nullableRound(value: number | null): number | null {
  return value == null ? null : round(value, 4);
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getMacroRegimeFeatureValues(snapshot: MacroRegimeSnapshot | null | undefined) {
  if (!snapshot?.available) {
    return {
      macroAvailable: 0,
      macroRiskScore: 0.5,
      macroRiskOff: 0,
      yieldCurveSpread: 0,
      ratesLevel: 0,
      inflationPressure: 0,
      unemploymentPressure: 0,
    };
  }
  return {
    macroAvailable: 1,
    macroRiskScore: snapshot.riskScore,
    macroRiskOff: snapshot.regime === "risk_off" ? 1 : 0,
    yieldCurveSpread: clamp((snapshot.yieldCurveSpread ?? 0) / 3, -1, 1),
    ratesLevel: clamp((snapshot.fedFundsRate ?? 0) / 8, 0, 1),
    inflationPressure: clamp(((snapshot.cpiYoY ?? 2) - 2) / 6, 0, 1),
    unemploymentPressure: clamp(((snapshot.unemploymentRate ?? 4) - 4) / 6, 0, 1),
  };
}
