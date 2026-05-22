import { createHash } from "crypto";
import type { MacroRegimeSnapshot } from "../data/market-intelligence-types";
import type { MarketRegimeSnapshot } from "../regime/market-regime";
import { fetchRecentNews, type NewsItem } from "../sentiment/news-aggregator";
import { storage } from "../storage";
import { NIM_MODELS, nimClient } from "./nim-client";

export interface SignalContext {
  strategy: string;
  rsi: number;
  macd: number;
  volumeRatio: number;
  dayChange: number;
  regime: MarketRegimeSnapshot | string | null;
  macroRegime?: MacroRegimeSnapshot | null;
  asOfDate?: string | null;
  vixLevel?: number | null;
  spyChange5dPct?: number | null;
  fedStance?: string | null;
  historicalMode?: boolean;
  replayDate?: string | null;
  userId?: number;
}

export interface NimFeatures {
  nim_sentiment_score: number;
  nim_macro_stance: number;
  nim_signal_quality: number;
  nim_available: boolean;
}

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const DEFAULT_NIM_FEATURES: NimFeatures = {
  nim_sentiment_score: 0,
  nim_macro_stance: 0,
  nim_signal_quality: 0.5,
  nim_available: false,
};

const SENTIMENT_TTL_MS = 15 * 60_000;
const MACRO_TTL_MS = 15 * 60_000;
const FROZEN_FEATURE_TTL_MS = 5 * 60_000;
const sentimentCache = new Map<string, CacheEntry<number>>();
const macroCache = new Map<string, CacheEntry<number>>();

type FrozenNimDataset = {
  expiresAt: number;
  bySymbolDate: Map<string, NimFeatures>;
  mean: NimFeatures;
};

const frozenFeatureCache = new Map<number, FrozenNimDataset>();

// Pre-seed map populated by prefetchNimForBacktest — symbol → NimFeatures.
// getFrozenNimFeatures checks this before falling back to the DB dataset mean
// so every symbol in the backtest gets real NIM data, not a constant average.
const preSeedNimMap = new Map<string, NimFeatures>();

export function clearNimPreSeedCache(): void {
  preSeedNimMap.clear();
  frozenFeatureCache.clear();
}

export async function prefetchNimForBacktest(
  symbols: string[],
  opts: {
    userId?: number;
    requestsPerMinute?: number;
    onProgress?: (done: number, total: number, symbol: string) => void;
  } = {},
): Promise<{ prefetched: number; skipped: number; errors: number }> {
  if (!isNimConfigured()) {
    console.log("[NIM-PREFETCH] NIM not configured — skipping pre-fetch.");
    return { prefetched: 0, skipped: symbols.length, errors: 0 };
  }

  // Each symbol needs 2 NIM calls (sentiment + signal quality; macro is shared/cached).
  // We budget at rpmCap requests per minute with a small jitter buffer.
  const rpmCap = Math.max(1, Math.min(opts.requestsPerMinute ?? 15, 20));
  const delayPerRequestMs = Math.ceil((60_000 / rpmCap) * 1.1); // 10% safety margin
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));

  console.log(
    `[NIM-PREFETCH] Starting pre-fetch for ${unique.length} symbols ` +
    `(${rpmCap} req/min, ~${Math.ceil(unique.length * 2 * delayPerRequestMs / 60_000)} min estimated).`,
  );

  // Build a neutral-ish signal context for macro stance (shared for all symbols in this run).
  // Signal quality is per-symbol; sentiment is per-symbol.
  const sharedContext: SignalContext = {
    strategy: "momentum",
    rsi: 50,
    macd: 0,
    volumeRatio: 1,
    dayChange: 0,
    regime: "trending",
    asOfDate: new Date().toISOString(),
    fedStance: "historical backtest context",
    historicalMode: false,
  };

  let prefetched = 0;
  let skipped = 0;
  let errors = 0;

  for (let i = 0; i < unique.length; i++) {
    const symbol = unique[i]!;

    // Skip symbols already in the pre-seed map (e.g. from a previous partial run)
    if (preSeedNimMap.has(symbol)) {
      skipped++;
      opts.onProgress?.(i + 1, unique.length, symbol);
      continue;
    }

    try {
      // Fetch sentiment and signal quality in parallel (2 requests), macro is cached after first call
      const [sentiment, quality, macro] = await Promise.all([
        getNimSentimentScore(symbol).catch(() => null),
        getNimSignalQuality(symbol, { ...sharedContext, strategy: "momentum" }).catch(() => null),
        getNimMacroStance(sharedContext).catch(() => null),
      ]);

      const features: NimFeatures = {
        nim_sentiment_score: sentiment ?? DEFAULT_NIM_FEATURES.nim_sentiment_score,
        nim_macro_stance: macro ?? DEFAULT_NIM_FEATURES.nim_macro_stance,
        nim_signal_quality: quality ?? DEFAULT_NIM_FEATURES.nim_signal_quality,
        nim_available: sentiment != null || macro != null || quality != null,
      };

      preSeedNimMap.set(symbol, features);
      // Also invalidate the frozen dataset cache so the replayer picks up fresh data
      frozenFeatureCache.delete(opts.userId ?? 1);

      if (features.nim_available) {
        prefetched++;
        console.log(
          `[NIM-PREFETCH] ${symbol} (${i + 1}/${unique.length}): ` +
          `sentiment=${features.nim_sentiment_score.toFixed(2)} ` +
          `macro=${features.nim_macro_stance.toFixed(2)} ` +
          `quality=${features.nim_signal_quality.toFixed(2)}`,
        );
      } else {
        skipped++;
        console.warn(`[NIM-PREFETCH] ${symbol} (${i + 1}/${unique.length}): all three calls returned null — skipped.`);
      }
    } catch (err) {
      errors++;
      console.warn(`[NIM-PREFETCH] ${symbol}: unexpected error — ${err instanceof Error ? err.message : String(err)}`);
    }

    opts.onProgress?.(i + 1, unique.length, symbol);

    // Rate-limit delay between symbols (skip delay after last symbol)
    if (i < unique.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayPerRequestMs));
    }
  }

  console.log(
    `[NIM-PREFETCH] Complete: ${prefetched} prefetched, ${skipped} skipped, ${errors} errors. ` +
    `Pre-seed map now has ${preSeedNimMap.size} symbols.`,
  );
  return { prefetched, skipped, errors };
}

function isNimConfigured(): boolean {
  const enabled = (process.env.NIM_ENABLED ?? "true").trim().toLowerCase();
  const apiKey = process.env.NIM_API_KEY?.trim() ?? "";
  return enabled !== "0" && enabled !== "false" && apiKey.length > 0 && apiKey !== "your_nvidia_nim_api_key_here";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback;
}

function formatNumber(value: number | null | undefined, digits = 2): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "unknown";
}

function extractJsonObject(text: string | null): any | null {
  if (!text) return null;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function buildHeadlinesPrompt(symbol: string, articles: NewsItem[]): string {
  const headlines = articles
    .slice(0, 5)
    .map((article, index) => `${index + 1}. ${article.headline}${article.summary ? ` - ${article.summary}` : ""}`)
    .join("\n");

  return `Analyze the sentiment of these news headlines for stock symbol ${symbol}:
${headlines || "No recent headlines available."}

Respond with exactly this JSON format:
{
  "score": <number from -1.0 (very bearish) to 1.0 (very bullish)>,
  "confidence": <number from 0.0 to 1.0>,
  "reasoning": "<one sentence max>"
}`;
}

function buildMacroSnapshotString(context: SignalContext): string {
  const macro = context.macroRegime;
  const regime =
    typeof context.regime === "string"
      ? context.regime
      : context.regime?.summary ?? context.regime?.regime ?? "unknown";
  const asOfDate = context.asOfDate?.trim() || new Date().toISOString();
  const fedStance =
    context.fedStance?.trim() ||
    (macro?.fedFundsRate == null
      ? "unknown"
      : macro.fedFundsRate >= 5
        ? "restrictive/high-rate stance"
        : macro.fedFundsRate >= 3
          ? "moderately restrictive stance"
          : "accommodative/low-rate stance");

  if (!macro?.available) {
    return [
      `Specific date: ${asOfDate}`,
      `Market regime: ${regime}`,
      `VIX level: ${formatNumber(context.vixLevel)}`,
      `SPY 5d change %: ${formatNumber(context.spyChange5dPct)}`,
      `Fed stance: ${fedStance}`,
      "Macro regime data unavailable.",
    ].join("\n");
  }

  return [
    `Specific date: ${asOfDate}`,
    `Market regime: ${regime}`,
    `VIX level: ${formatNumber(context.vixLevel)}`,
    `SPY 5d change %: ${formatNumber(context.spyChange5dPct)}`,
    `Fed stance: ${fedStance}`,
    `Macro regime: ${macro.regime}`,
    `Macro risk score: ${macro.riskScore}`,
    `Yield curve spread: ${macro.yieldCurveSpread ?? "unknown"}`,
    `Fed funds rate: ${macro.fedFundsRate ?? "unknown"}`,
    `CPI YoY: ${macro.cpiYoY ?? "unknown"}`,
    `Unemployment rate: ${macro.unemploymentRate ?? "unknown"}`,
  ].join("\n");
}

function buildMacroFallbackStance(context: SignalContext): number {
  const macro = context.macroRegime;
  let stance = 0;
  const spyChange = typeof context.spyChange5dPct === "number" && Number.isFinite(context.spyChange5dPct)
    ? context.spyChange5dPct
    : 0;
  const regime =
    typeof context.regime === "string"
      ? context.regime.toLowerCase()
      : `${context.regime?.summary ?? ""} ${context.regime?.regime ?? ""}`.toLowerCase();
  stance += clamp(spyChange / 6, -0.6, 0.6);

  if (macro?.available) {
    stance += clamp((0.5 - macro.riskScore) * 1.1, -0.45, 0.45);
    if (macro.regime === "risk_on") stance += 0.15;
    if (macro.regime === "risk_off") stance -= 0.15;
  } else {
    if (regime.includes("bullish") || regime.includes("risk_on")) stance += 0.12;
    if (regime.includes("bearish") || regime.includes("risk_off")) stance -= 0.12;
    if (regime.includes("volatile") || regime.includes("high vol")) stance -= 0.08;
  }

  if (typeof context.vixLevel === "number" && Number.isFinite(context.vixLevel)) {
    if (context.vixLevel >= 30) stance -= 0.2;
    else if (context.vixLevel <= 16) stance += 0.1;
  }

  return Math.round(clamp(stance, -1, 1) * 100) / 100;
}

function cacheGet<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

function normalizeReplayDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const date = new Date(trimmed);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

function averageNimFeatures(rows: Array<{
  nimSentimentScore: number | null;
  nimMacroStance: number | null;
  nimSignalQuality: number | null;
  nimAvailable: number | null;
}>): NimFeatures {
  if (rows.length === 0) return { ...DEFAULT_NIM_FEATURES };
  const totals = rows.reduce(
    (acc, row) => {
      acc.sentiment += Number(row.nimSentimentScore ?? DEFAULT_NIM_FEATURES.nim_sentiment_score);
      acc.macro += Number(row.nimMacroStance ?? DEFAULT_NIM_FEATURES.nim_macro_stance);
      acc.quality += Number(row.nimSignalQuality ?? DEFAULT_NIM_FEATURES.nim_signal_quality);
      acc.available += row.nimAvailable === 1 ? 1 : 0;
      return acc;
    },
    { sentiment: 0, macro: 0, quality: 0, available: 0 },
  );
  return {
    nim_sentiment_score: clamp(totals.sentiment / rows.length, -1, 1),
    nim_macro_stance: clamp(totals.macro / rows.length, -1, 1),
    nim_signal_quality: clamp(totals.quality / rows.length, 0, 1),
    nim_available: totals.available > 0,
  };
}

async function getFrozenNimDataset(userId: number): Promise<FrozenNimDataset> {
  const cached = frozenFeatureCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const rows = await storage.getBacktestTrainingExamples(userId, { limit: 20_000 });
  const usableRows = rows.filter((row) => row.nimAvailable === 1);
  const sourceRows = usableRows.length > 0 ? usableRows : rows;
  const grouped = new Map<string, typeof sourceRows>();
  for (const row of sourceRows) {
    const day = normalizeReplayDay(row.entryTime);
    if (!day) continue;
    const key = `${row.symbol.trim().toUpperCase()}|${day}`;
    const bucket = grouped.get(key);
    if (bucket) bucket.push(row);
    else grouped.set(key, [row]);
  }

  const bySymbolDate = new Map<string, NimFeatures>();
  for (const [key, bucket] of Array.from(grouped.entries())) {
    bySymbolDate.set(key, averageNimFeatures(bucket));
  }

  const dataset: FrozenNimDataset = {
    expiresAt: Date.now() + FROZEN_FEATURE_TTL_MS,
    bySymbolDate,
    mean: averageNimFeatures(sourceRows),
  };
  frozenFeatureCache.set(userId, dataset);
  return dataset;
}

async function getFrozenNimFeatures(symbol: string, replayDate: string, userId: number): Promise<NimFeatures> {
  const normalized = symbol.trim().toUpperCase();
  const day = normalizeReplayDay(replayDate);
  if (!day) return { ...DEFAULT_NIM_FEATURES };

  const dataset = await getFrozenNimDataset(userId);

  // 1. Exact symbol+date match from DB training examples (best — real historical data)
  const exact = dataset.bySymbolDate.get(`${normalized}|${day}`);
  if (exact) return { ...exact, nim_available: true };

  // 2. Pre-seed map from prefetchNimForBacktest (second best — real live data for this symbol)
  const preSeed = preSeedNimMap.get(normalized);
  if (preSeed) return { ...preSeed };

  // 3. Dataset mean fallback (worst — constant for all symbols without real data)
  return { ...dataset.mean, nim_available: dataset.mean.nim_available };
}

export async function getNimSentimentScore(symbol: string): Promise<number | null> {
  if (!isNimConfigured()) return null;

  const normalized = symbol.trim().toUpperCase();
  const cached = cacheGet(sentimentCache, normalized);
  if (cached != null) return cached;

  try {
    const articles = (await fetchRecentNews(normalized, 7)).slice(0, 5);
    const response = await nimClient.askModel(
      NIM_MODELS.SENTIMENT,
      "You are a financial news sentiment analyst. You must respond with ONLY a JSON object, no other text.",
      buildHeadlinesPrompt(normalized, articles),
      220,
    );
    const parsed = extractJsonObject(response);
    if (!parsed) return null;
    const score = readNumber(parsed.score, 0, -1, 1);
    cacheSet(sentimentCache, normalized, score, SENTIMENT_TTL_MS);
    return score;
  } catch (error) {
    console.warn(`[NIM] Sentiment feature failed for ${normalized}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

export async function getNimMacroStance(context: SignalContext): Promise<number | null> {
  if (!isNimConfigured()) return null;

  const snapshot = buildMacroSnapshotString(context);
  const cacheKey = createHash("sha1").update(snapshot).digest("hex");
  const cached = cacheGet(macroCache, cacheKey);
  if (cached != null) return cached;
  const fallbackStance = buildMacroFallbackStance(context);

  if (!context.macroRegime?.available && context.asOfDate) {
    cacheSet(macroCache, cacheKey, fallbackStance, MACRO_TTL_MS);
    return fallbackStance;
  }

  try {
    const response = await nimClient.askModel(
      NIM_MODELS.REASONING,
      "You are a macro market analyst. Respond with ONLY JSON.",
      `Given these current macro indicators:
${snapshot}

Rate the current macro environment for equity long positions.
{
  "stance": <-1.0 to 1.0, where -1=very bearish macro, 1=very bullish macro>,
  "confidence": <0.0 to 1.0>
}`,
      180,
    );
    const parsed = extractJsonObject(response);
    if (!parsed) {
      console.warn(`[NIM] Macro parse failed. Raw response: ${(response ?? "").slice(0, 500)}`);
      cacheSet(macroCache, cacheKey, fallbackStance, MACRO_TTL_MS);
      return fallbackStance;
    }
    const stance = readNumber(parsed.stance, 0, -1, 1);
    cacheSet(macroCache, cacheKey, stance, MACRO_TTL_MS);
    return stance;
  } catch (error) {
    console.warn(`[NIM] Macro feature failed: ${error instanceof Error ? error.message : String(error)}`);
    cacheSet(macroCache, cacheKey, fallbackStance, MACRO_TTL_MS);
    return fallbackStance;
  }
}

export async function getNimSignalQuality(symbol: string, context: SignalContext): Promise<number | null> {
  if (!isNimConfigured()) return null;

  if (context.historicalMode) {
    const regime =
      typeof context.regime === "string"
        ? context.regime.toLowerCase()
        : `${context.regime?.summary ?? ""} ${context.regime?.regime ?? ""}`.toLowerCase();
    const rsi = Number.isFinite(context.rsi) ? context.rsi : 50;
    const macd = Number.isFinite(context.macd) ? context.macd : 0;
    const volumeRatio = Number.isFinite(context.volumeRatio) ? context.volumeRatio : 1;
    const dayChange = Number.isFinite(context.dayChange) ? context.dayChange : 0;
    const momentumSetup =
      clamp((rsi - 45) / 45, -0.25, 0.25) +
      clamp(macd * 2, -0.2, 0.2) +
      clamp((volumeRatio - 1) * 0.12, -0.12, 0.12) +
      clamp(dayChange / 12, -0.18, 0.18);
    const regimeAdjustment =
      (regime.includes("bullish") ? 0.08 : 0) -
      (regime.includes("bearish") ? 0.1 : 0) -
      (regime.includes("volatile") || regime.includes("high vol") ? 0.05 : 0);
    return Math.round(clamp(0.55 + momentumSetup + regimeAdjustment, 0.1, 0.85) * 100) / 100;
  }

  const invalidFields = [
    ["rsi", context.rsi],
    ["macd", context.macd],
    ["volumeRatio", context.volumeRatio],
    ["dayChange", context.dayChange],
  ].filter(([, value]) => typeof value !== "number" || !Number.isFinite(value as number));
  if (invalidFields.length > 0) {
    console.warn(
      `[NIM] Signal quality invalid context for ${symbol}: ${invalidFields
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(", ")}`,
    );
  }

  const regime =
    typeof context.regime === "string"
      ? context.regime
      : context.regime?.summary ?? context.regime?.regime ?? "unknown";

  try {
    const response = await nimClient.askModel(
      NIM_MODELS.GENERAL,
      "You are a quantitative trading signal quality assessor. Respond with ONLY JSON.",
      `Assess the quality of this trading signal setup:
Symbol: ${symbol}
Strategy: ${context.strategy}
RSI: ${context.rsi}
MACD histogram: ${context.macd}
Volume vs 20d avg: ${context.volumeRatio}
Day change %: ${context.dayChange}
Market regime: ${regime}

{
  "quality_score": <0.0 to 1.0, where 1.0 = very high conviction setup>,
  "confidence": <0.0 to 1.0>,
  "key_reason": "<one sentence>"
}

Use 0.5 for an average or mixed setup. Reserve scores below 0.2 only for clearly invalid, contradictory, or dangerous setups.}`,
      220,
    );
    console.info(`[NIM] Signal quality raw response for ${symbol}: ${(response ?? "").slice(0, 500)}`);
    const parsed = extractJsonObject(response);
    if (!parsed) {
      console.warn(`[NIM] Signal quality JSON parse failed for ${symbol}. Raw response: ${(response ?? "").slice(0, 500)}`);
      return null;
    }
    if (!("quality_score" in parsed)) {
      console.warn(`[NIM] Signal quality missing quality_score for ${symbol}. Parsed: ${JSON.stringify(parsed).slice(0, 500)}`);
      return null;
    }
    return readNumber(parsed.quality_score, 0.5, 0, 1);
  } catch (error) {
    console.warn(`[NIM] Signal quality feature failed for ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

export async function generateNimFeatures(
  symbol: string,
  signalContext: SignalContext,
): Promise<NimFeatures> {
  if (signalContext.replayDate) {
    return getFrozenNimFeatures(symbol, signalContext.replayDate, signalContext.userId ?? 1);
  }

  if (!isNimConfigured()) {
    return { ...DEFAULT_NIM_FEATURES };
  }

  const [sentiment, macro, quality] = await Promise.all([
    getNimSentimentScore(symbol),
    getNimMacroStance(signalContext),
    getNimSignalQuality(symbol, signalContext),
  ]);

  return {
    nim_sentiment_score: sentiment ?? DEFAULT_NIM_FEATURES.nim_sentiment_score,
    nim_macro_stance: macro ?? DEFAULT_NIM_FEATURES.nim_macro_stance,
    nim_signal_quality: quality ?? DEFAULT_NIM_FEATURES.nim_signal_quality,
    nim_available: sentiment != null || macro != null || quality != null,
  };
}

export function getNimFeatureCacheStats() {
  const now = Date.now();
  for (const [key, entry] of Array.from(sentimentCache.entries())) {
    if (entry.expiresAt <= now) sentimentCache.delete(key);
  }
  for (const [key, entry] of Array.from(macroCache.entries())) {
    if (entry.expiresAt <= now) macroCache.delete(key);
  }
  return {
    sentiment: sentimentCache.size,
    macro: macroCache.size,
  };
}

export function getDefaultNimFeatures(): NimFeatures {
  return { ...DEFAULT_NIM_FEATURES };
}
