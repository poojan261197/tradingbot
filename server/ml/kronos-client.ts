import * as alpaca from "../alpaca-client";

export type KronosTimeframe = "5Min" | "1Day";
export type KronosSignalDirection = "bullish" | "bearish";
export type KronosAgreement = "agree" | "disagree" | "neutral";
export type KronosStatus = KronosAgreement | "unavailable" | "insufficient_context" | "disabled";
export type KronosGateAction = "allow" | "block" | "rank_boost" | "rank_penalty" | "execution_blocked";
export type KronosConfidence = "low" | "medium" | "high";

export interface KronosBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface KronosCheckRequest {
  symbol: string;
  assetType: "stock" | "crypto";
  timeframe: KronosTimeframe;
  signalDirection: KronosSignalDirection;
  referencePrice: number;
  bars: KronosBar[];
  predLen: number;
  sampleCount: number;
}

export interface KronosCheckResponse {
  ok: boolean;
  model: string;
  tokenizer: string;
  device: string;
  timeframe: KronosTimeframe;
  predLen: number;
  forecastReturnPct: number;
  directionalReturnPct: number;
  favorableExcursionPct: number;
  adverseExcursionPct: number;
  atrPct: number | null;
  edgeAtr: number | null;
  agreement: KronosAgreement;
  confidence: KronosConfidence;
  forecastBars: KronosBar[];
  latencyMs: number;
}

export interface KronosSnapshot {
  status: KronosStatus;
  gateAction: KronosGateAction;
  model: string | null;
  timeframe: KronosTimeframe | null;
  predLen: number | null;
  forecastReturnPct: number | null;
  directionalReturnPct: number | null;
  edgeAtr: number | null;
  confidence: KronosConfidence | null;
  reason: string;
  latencyMs: number | null;
}

export interface KronosSignalCheck {
  allowed: boolean;
  rankMultiplier: number;
  snapshot: KronosSnapshot;
}

export interface KronosConfig {
  enabled: boolean;
  mode: "live_gate" | "shadow";
  failOpen: boolean;
  baseUrl: string;
  timeoutMs: number;
  lookbackBars: number;
  minLookbackBars: number;
  intradayTimeframe: KronosTimeframe;
  intradayPredLen: number;
  dailyTimeframe: KronosTimeframe;
  dailyPredLen: number;
  sampleCount: number;
  strongDisagreeEdgeAtr: number;
  minAbsDisagreeReturnStock: number;
  minAbsDisagreeReturnCrypto: number;
  agreeRankMultiplier: number;
  weakDisagreeRankMultiplier: number;
}

interface CheckSignalParams {
  userId: number;
  symbol: string;
  baseSymbol?: string | null;
  assetType: "stock" | "crypto";
  strategy: string;
  direction: "bullish" | "bearish" | "neutral";
  referencePrice?: number | null;
}

const DEFAULT_CONFIG: KronosConfig = {
  enabled: true,
  mode: "live_gate",
  failOpen: false,
  baseUrl: "http://127.0.0.1:8011",
  timeoutMs: 12_000,
  lookbackBars: 400,
  minLookbackBars: 120,
  intradayTimeframe: "5Min",
  intradayPredLen: 12,
  dailyTimeframe: "1Day",
  dailyPredLen: 5,
  sampleCount: 3,
  strongDisagreeEdgeAtr: -0.35,
  minAbsDisagreeReturnStock: 0.0015,
  minAbsDisagreeReturnCrypto: 0.0025,
  agreeRankMultiplier: 1.08,
  weakDisagreeRankMultiplier: 0.85,
};

const forecastCache = new Map<string, { latestBarTime: string; checkedAtMs: number; result: KronosSignalCheck }>();
const CACHE_TTL_MS = 60_000;

export function readKronosConfigFromEnv(env: NodeJS.ProcessEnv = process.env): KronosConfig {
  const mode = (env.KRONOS_MODE ?? DEFAULT_CONFIG.mode).trim().toLowerCase();
  return {
    enabled: parseBool(env.KRONOS_ENABLED, DEFAULT_CONFIG.enabled),
    mode: mode === "shadow" ? "shadow" : "live_gate",
    failOpen: parseBool(env.KRONOS_FAIL_OPEN, DEFAULT_CONFIG.failOpen),
    baseUrl: (env.KRONOS_BASE_URL ?? DEFAULT_CONFIG.baseUrl).trim().replace(/\/+$/, ""),
    timeoutMs: parseIntEnv(env.KRONOS_TIMEOUT_MS, DEFAULT_CONFIG.timeoutMs, 1_000, 120_000),
    lookbackBars: parseIntEnv(env.KRONOS_LOOKBACK_BARS, DEFAULT_CONFIG.lookbackBars, 20, 2_048),
    minLookbackBars: parseIntEnv(env.KRONOS_MIN_LOOKBACK_BARS, DEFAULT_CONFIG.minLookbackBars, 20, 2_048),
    intradayTimeframe: parseTimeframe(env.KRONOS_INTRADAY_TIMEFRAME, DEFAULT_CONFIG.intradayTimeframe),
    intradayPredLen: parseIntEnv(env.KRONOS_INTRADAY_PRED_LEN, DEFAULT_CONFIG.intradayPredLen, 1, 500),
    dailyTimeframe: parseTimeframe(env.KRONOS_DAILY_TIMEFRAME, DEFAULT_CONFIG.dailyTimeframe),
    dailyPredLen: parseIntEnv(env.KRONOS_DAILY_PRED_LEN, DEFAULT_CONFIG.dailyPredLen, 1, 120),
    sampleCount: parseIntEnv(env.KRONOS_SAMPLE_COUNT, DEFAULT_CONFIG.sampleCount, 1, 20),
    strongDisagreeEdgeAtr: parseFloatEnv(env.KRONOS_STRONG_DISAGREE_EDGE_ATR, DEFAULT_CONFIG.strongDisagreeEdgeAtr, -10, 10),
    minAbsDisagreeReturnStock: parseFloatEnv(
      env.KRONOS_MIN_ABS_DISAGREE_RETURN_STOCK,
      DEFAULT_CONFIG.minAbsDisagreeReturnStock,
      0,
      1,
    ),
    minAbsDisagreeReturnCrypto: parseFloatEnv(
      env.KRONOS_MIN_ABS_DISAGREE_RETURN_CRYPTO,
      DEFAULT_CONFIG.minAbsDisagreeReturnCrypto,
      0,
      1,
    ),
    agreeRankMultiplier: parseFloatEnv(env.KRONOS_AGREE_RANK_MULTIPLIER, DEFAULT_CONFIG.agreeRankMultiplier, 0.1, 5),
    weakDisagreeRankMultiplier: parseFloatEnv(
      env.KRONOS_WEAK_DISAGREE_RANK_MULTIPLIER,
      DEFAULT_CONFIG.weakDisagreeRankMultiplier,
      0.1,
      5,
    ),
  };
}

export async function getKronosHealth(config = readKronosConfigFromEnv()): Promise<Record<string, unknown>> {
  if (!config.enabled) return { ok: true, enabled: false, status: "disabled" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, 5_000));
  try {
    const response = await fetch(`${config.baseUrl}/health`, { signal: controller.signal });
    const payload = await response.json().catch(() => ({}));
    return { ok: response.ok, enabled: true, ...payload };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSignalWithKronos(
  params: CheckSignalParams,
  config = readKronosConfigFromEnv(),
): Promise<KronosSignalCheck> {
  if (!config.enabled) {
    return disabledCheck();
  }
  if (params.direction !== "bullish" && params.direction !== "bearish") {
    return disabledCheck("Kronos skipped neutral signal.");
  }

  const timeframe = selectKronosTimeframe(params.strategy, config);
  const predLen = timeframe === config.dailyTimeframe ? config.dailyPredLen : config.intradayPredLen;
  const symbol = (params.baseSymbol || params.symbol).trim().toUpperCase();
  let bars: KronosBar[];
  try {
    bars = await loadKronosBars({
      userId: params.userId,
      symbol,
      assetType: params.assetType,
      timeframe,
      lookbackBars: config.lookbackBars,
    });
  } catch (error) {
    return unavailableCheck({
      status: "unavailable",
      gateAction: config.failOpen ? "allow" : "execution_blocked",
      allowed: config.failOpen || config.mode === "shadow",
      reason: `Kronos could not load ${timeframe} bars for ${symbol}: ${error instanceof Error ? error.message : String(error)}`,
      timeframe,
      predLen,
    });
  }
  const latestBarTime = bars.at(-1)?.t ?? "none";
  const cacheKey = [
    symbol,
    params.assetType,
    timeframe,
    params.direction,
    latestBarTime,
    predLen,
    config.sampleCount,
  ].join("|");
  const cached = forecastCache.get(cacheKey);
  if (cached && cached.latestBarTime === latestBarTime && Date.now() - cached.checkedAtMs < CACHE_TTL_MS) {
    return cached.result;
  }

  if (bars.length < config.minLookbackBars) {
    const result = unavailableCheck({
      status: "insufficient_context",
      gateAction: config.failOpen ? "allow" : "execution_blocked",
      allowed: config.failOpen || config.mode === "shadow",
      reason: `Kronos needs ${config.minLookbackBars} ${timeframe} bars; found ${bars.length}.`,
      timeframe,
      predLen,
    });
    forecastCache.set(cacheKey, { latestBarTime, checkedAtMs: Date.now(), result });
    return result;
  }

  const referencePrice = params.referencePrice && params.referencePrice > 0 ? params.referencePrice : bars.at(-1)?.c;
  if (!referencePrice || referencePrice <= 0) {
    return unavailableCheck({
      status: "insufficient_context",
      gateAction: config.failOpen ? "allow" : "execution_blocked",
      allowed: config.failOpen || config.mode === "shadow",
      reason: "Kronos missing a positive reference price.",
      timeframe,
      predLen,
    });
  }

  try {
    const response =
      process.env.NODE_ENV === "test" && process.env.KRONOS_TEST_USE_SIDECAR !== "true"
        ? deterministicKronosResponse({
            symbol,
            assetType: params.assetType,
            timeframe,
            signalDirection: params.direction,
            referencePrice,
            bars,
            predLen,
            sampleCount: config.sampleCount,
          })
        : await requestKronosCheck({
            symbol,
            assetType: params.assetType,
            timeframe,
            signalDirection: params.direction,
            referencePrice,
            bars,
            predLen,
            sampleCount: config.sampleCount,
          }, config);
    const result = evaluateKronosResponse(response, params.assetType, config);
    forecastCache.set(cacheKey, { latestBarTime, checkedAtMs: Date.now(), result });
    return result;
  } catch (error) {
    const result = unavailableCheck({
      status: "unavailable",
      gateAction: config.failOpen ? "allow" : "execution_blocked",
      allowed: config.failOpen || config.mode === "shadow",
      reason: `Kronos unavailable: ${error instanceof Error ? error.message : String(error)}`,
      timeframe,
      predLen,
    });
    forecastCache.set(cacheKey, { latestBarTime, checkedAtMs: Date.now(), result });
    return result;
  }
}

export function evaluateKronosResponse(
  response: KronosCheckResponse,
  assetType: "stock" | "crypto",
  config: KronosConfig = readKronosConfigFromEnv(),
): KronosSignalCheck {
  const minAbsReturn =
    assetType === "crypto" ? config.minAbsDisagreeReturnCrypto : config.minAbsDisagreeReturnStock;
  const isStrongDisagree =
    response.agreement === "disagree" &&
    response.directionalReturnPct <= -minAbsReturn &&
    response.edgeAtr != null &&
    response.edgeAtr <= config.strongDisagreeEdgeAtr;
  const rankMultiplier =
    response.agreement === "agree"
      ? config.agreeRankMultiplier
      : response.agreement === "disagree"
        ? config.weakDisagreeRankMultiplier
        : 1;
  const liveGateBlocks = config.mode === "live_gate" && isStrongDisagree;
  const gateAction: KronosGateAction = liveGateBlocks
    ? "block"
    : response.agreement === "agree"
      ? "rank_boost"
      : response.agreement === "disagree"
        ? "rank_penalty"
        : "allow";

  return {
    allowed: !liveGateBlocks,
    rankMultiplier,
    snapshot: {
      status: response.agreement,
      gateAction,
      model: response.model,
      timeframe: response.timeframe,
      predLen: response.predLen,
      forecastReturnPct: round(response.forecastReturnPct, 6),
      directionalReturnPct: round(response.directionalReturnPct, 6),
      edgeAtr: response.edgeAtr == null ? null : round(response.edgeAtr, 4),
      confidence: response.confidence,
      reason: liveGateBlocks
        ? `Kronos live gate blocked strong disagreement (${formatPct(response.directionalReturnPct)} directional, edge ${formatNullable(response.edgeAtr)} ATR).`
        : `Kronos ${response.agreement} (${formatPct(response.directionalReturnPct)} directional, edge ${formatNullable(response.edgeAtr)} ATR).`,
      latencyMs: response.latencyMs,
    },
  };
}

export function selectKronosTimeframe(strategy: string, config = readKronosConfigFromEnv()): KronosTimeframe {
  const normalized = strategy.toLowerCase();
  if (
    normalized.includes("daily") ||
    normalized.includes("ibs") ||
    normalized.includes("rayner") ||
    normalized.includes("vix_mean_reversion") ||
    normalized.includes("relative_strength") ||
    normalized.includes("trend_following")
  ) {
    return config.dailyTimeframe;
  }
  return config.intradayTimeframe;
}

export async function requestKronosCheck(request: KronosCheckRequest, config: KronosConfig): Promise<KronosCheckResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(`${config.baseUrl}/check-signal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status}${detail ? ` ${detail.slice(0, 160)}` : ""}`);
    }
    return validateKronosResponse(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

async function loadKronosBars(params: {
  userId: number;
  symbol: string;
  assetType: "stock" | "crypto";
  timeframe: KronosTimeframe;
  lookbackBars: number;
}): Promise<KronosBar[]> {
  const end = new Date();
  const start = new Date(end);
  if (params.timeframe === "1Day") {
    start.setUTCDate(start.getUTCDate() - Math.max(260, params.lookbackBars * 3));
  } else {
    start.setUTCDate(start.getUTCDate() - Math.max(8, Math.ceil(params.lookbackBars / 40) + 4));
  }

  const barsMap =
    params.assetType === "crypto"
      ? await alpaca.getCryptoBarsRange([params.symbol], params.timeframe, start.toISOString(), end.toISOString(), params.userId)
      : await alpaca.getStockBarsRange([params.symbol], params.timeframe, start.toISOString(), end.toISOString(), params.userId);
  return (barsMap.get(params.symbol) ?? [])
    .filter((bar) => isFiniteBar(bar))
    .slice(-params.lookbackBars)
    .map((bar) => ({
      t: bar.t,
      o: Number(bar.o),
      h: Number(bar.h),
      l: Number(bar.l),
      c: Number(bar.c),
      v: Number(bar.v ?? 0),
    }));
}

function validateKronosResponse(payload: unknown): KronosCheckResponse {
  if (!payload || typeof payload !== "object") throw new Error("invalid Kronos response");
  const value = payload as Partial<KronosCheckResponse>;
  if (value.ok !== true) throw new Error("Kronos response not ok");
  if (value.agreement !== "agree" && value.agreement !== "disagree" && value.agreement !== "neutral") {
    throw new Error("Kronos response missing agreement");
  }
  const timeframe = value.timeframe === "1Day" ? "1Day" : "5Min";
  return {
    ok: true,
    model: String(value.model ?? "unknown"),
    tokenizer: String(value.tokenizer ?? "unknown"),
    device: String(value.device ?? "unknown"),
    timeframe,
    predLen: finiteNumber(value.predLen, 0),
    forecastReturnPct: finiteNumber(value.forecastReturnPct, 0),
    directionalReturnPct: finiteNumber(value.directionalReturnPct, 0),
    favorableExcursionPct: finiteNumber(value.favorableExcursionPct, 0),
    adverseExcursionPct: finiteNumber(value.adverseExcursionPct, 0),
    atrPct: value.atrPct == null ? null : finiteNumber(value.atrPct, 0),
    edgeAtr: value.edgeAtr == null ? null : finiteNumber(value.edgeAtr, 0),
    agreement: value.agreement,
    confidence: value.confidence === "high" || value.confidence === "medium" ? value.confidence : "low",
    forecastBars: Array.isArray(value.forecastBars) ? value.forecastBars.filter(isFiniteBar).map(normalizeBar) : [],
    latencyMs: finiteNumber(value.latencyMs, 0),
  };
}

function deterministicKronosResponse(request: KronosCheckRequest): KronosCheckResponse {
  const first = request.bars.at(-Math.min(request.bars.length, 12)) ?? request.bars[0]!;
  const last = request.bars.at(-1)!;
  const trendReturn = first.c > 0 ? (last.c - first.c) / first.c : 0;
  const forecastReturnPct = clamp(trendReturn / 2, -0.03, 0.03);
  const directionSign = request.signalDirection === "bullish" ? 1 : -1;
  const directionalReturnPct = forecastReturnPct * directionSign;
  const agreement =
    Math.abs(forecastReturnPct) < 0.0005
      ? "neutral"
      : directionalReturnPct > 0
        ? "agree"
        : "disagree";
  const atrPct = averageTrueRangePct(request.bars);
  const edgeAtr = atrPct && atrPct > 0 ? directionalReturnPct / atrPct : null;
  const forecastBars = Array.from({ length: request.predLen }, (_, index) => {
    const stepReturn = forecastReturnPct * ((index + 1) / request.predLen);
    const close = request.referencePrice * (1 + stepReturn);
    return {
      t: new Date(new Date(last.t).getTime() + (index + 1) * 60_000).toISOString(),
      o: request.referencePrice,
      h: Math.max(request.referencePrice, close),
      l: Math.min(request.referencePrice, close),
      c: close,
      v: last.v,
    };
  });
  return {
    ok: true,
    model: "deterministic-test-kronos",
    tokenizer: "deterministic",
    device: "test",
    timeframe: request.timeframe,
    predLen: request.predLen,
    forecastReturnPct,
    directionalReturnPct,
    favorableExcursionPct: Math.max(0, directionalReturnPct),
    adverseExcursionPct: Math.min(0, directionalReturnPct),
    atrPct,
    edgeAtr,
    agreement,
    confidence: Math.abs(directionalReturnPct) > 0.005 ? "high" : "medium",
    forecastBars,
    latencyMs: 0,
  };
}

function disabledCheck(reason = "Kronos disabled."): KronosSignalCheck {
  return {
    allowed: true,
    rankMultiplier: 1,
    snapshot: {
      status: "disabled",
      gateAction: "allow",
      model: null,
      timeframe: null,
      predLen: null,
      forecastReturnPct: null,
      directionalReturnPct: null,
      edgeAtr: null,
      confidence: null,
      reason,
      latencyMs: null,
    },
  };
}

function unavailableCheck(params: {
  status: "unavailable" | "insufficient_context";
  gateAction: KronosGateAction;
  allowed: boolean;
  reason: string;
  timeframe: KronosTimeframe;
  predLen: number;
}): KronosSignalCheck {
  return {
    allowed: params.allowed,
    rankMultiplier: 1,
    snapshot: {
      status: params.status,
      gateAction: params.gateAction,
      model: null,
      timeframe: params.timeframe,
      predLen: params.predLen,
      forecastReturnPct: null,
      directionalReturnPct: null,
      edgeAtr: null,
      confidence: null,
      reason: params.reason,
      latencyMs: null,
    },
  };
}

function averageTrueRangePct(bars: KronosBar[], lookback = 14): number | null {
  const window = bars.slice(-Math.min(bars.length, lookback + 1));
  if (window.length < 2) return null;
  const trueRanges: number[] = [];
  for (let index = 1; index < window.length; index += 1) {
    const current = window[index]!;
    const previous = window[index - 1]!;
    trueRanges.push(Math.max(current.h - current.l, Math.abs(current.h - previous.c), Math.abs(current.l - previous.c)));
  }
  const latestClose = window.at(-1)?.c ?? 0;
  if (latestClose <= 0) return null;
  return trueRanges.reduce((sum, value) => sum + value, 0) / trueRanges.length / latestClose;
}

function normalizeBar(bar: Partial<KronosBar>): KronosBar {
  return {
    t: String(bar.t ?? new Date().toISOString()),
    o: Number(bar.o),
    h: Number(bar.h),
    l: Number(bar.l),
    c: Number(bar.c),
    v: Number(bar.v ?? 0),
  };
}

function isFiniteBar(bar: Partial<KronosBar> | alpaca.StockBar): boolean {
  return [bar.o, bar.h, bar.l, bar.c].every((value) => Number.isFinite(Number(value)));
}

function parseTimeframe(raw: string | undefined, fallback: KronosTimeframe): KronosTimeframe {
  return raw === "1Day" || raw === "5Min" ? raw : fallback;
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw == null || raw.trim() === "") return fallback;
  const value = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  return fallback;
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function parseFloatEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function finiteNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function formatNullable(value: number | null): string {
  return value == null ? "n/a" : value.toFixed(2);
}
