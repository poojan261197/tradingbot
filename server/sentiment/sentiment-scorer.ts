// ============================================================
// SENTIMENT SCORER - finance-specific model scoring with Claude/keyword
// fallbacks. External consumers still use
// getSymbolSentiment/getBatchSentiment/isSentimentAligned.
// ============================================================

import { createHash } from "crypto";
import { storage } from "../storage";
import { getCachedJson, isCacheFresh, setCachedJson } from "../data/external-data-cache";
import { fetchRecentNews, getSentimentTtlMs, type NewsItem } from "./news-aggregator.js";
import { NIM_MODELS, nimClient } from "../nim/nim-client";

const BULLISH_WORDS = new Set([
  "surge", "surges", "surged", "rally", "rallies", "rallied", "jump", "jumps", "jumped",
  "soar", "soars", "soared", "rocket", "rockets", "rocketed", "moon", "breakout", "breaksout",
  "beats", "beat", "smash", "smashes", "crush", "crushes", "outperform", "outperforms",
  "exceed", "exceeds", "strong", "strength", "growth", "growing", "expand", "expansion",
  "upgrade", "upgrades", "buy", "bullish", "positive", "optimistic", "confidence",
  "partnership", "deal", "contract", "acquisition", "merger", "recover", "recovery",
  "bounce", "bounces", "rebound", "rebounds",
]);

const BEARISH_WORDS = new Set([
  "drop", "drops", "dropped", "fall", "falls", "fell", "plunge", "plunges", "plunged",
  "crash", "crashes", "crashed", "collapse", "collapses", "slide", "slides", "sliding",
  "tank", "tanks", "tanked", "sink", "sinks", "sank", "miss", "misses", "missed",
  "underperform", "underperforms", "weak", "weakness", "decline", "declining", "slowdown",
  "stagnant", "struggle", "struggles", "downgrade", "downgrades", "sell", "bearish",
  "negative", "pessimistic", "concern", "warning", "risk", "investigation", "lawsuit",
  "layoff", "layoffs", "cut", "cuts", "volatility", "volatile", "uncertainty", "uncertain",
  "instability",
]);

const STRONG_MODIFIERS = new Set([
  "massive",
  "huge",
  "major",
  "significant",
  "sharp",
  "steep",
  "dramatic",
  "substantial",
  "considerable",
  "big",
  "large",
]);

const CACHE_TTL_MS = getSentimentTtlMs();
const CLAUDE_CACHE_TTL_MS = 10 * 60 * 1000;
const CLAUDE_SENTIMENT_RPM = Math.max(1, parseInt(process.env.CLAUDE_SENTIMENT_RPM ?? "30", 10));
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL?.trim() || "claude-haiku-4-5-20251001";
const SENTIMENT_PROVIDER = (process.env.SENTIMENT_PROVIDER ?? "auto").trim().toLowerCase();
const FINBERT_MODEL_ID = process.env.FINBERT_MODEL_ID?.trim() || "ProsusAI/finbert";
const FINBERT_TIMEOUT_MS = clampInt(process.env.FINBERT_TIMEOUT_MS, 2_500, 500, 30_000);
const FINBERT_MAX_ARTICLES = clampInt(process.env.FINBERT_MAX_ARTICLES, 8, 1, 20);
const FINBERT_CACHE_TTL_MS = clampInt(process.env.FINBERT_CACHE_TTL_MINUTES, 10, 1, 24 * 60) * 60_000;
const HF_INFERENCE_BASE_URL =
  process.env.HUGGINGFACE_INFERENCE_BASE_URL?.trim() ||
  "https://router.huggingface.co/hf-inference/models";
const HF_API_KEY = process.env.HUGGINGFACE_API_KEY?.trim() || process.env.HF_TOKEN?.trim() || "";

type SentimentModelUsed = "claude" | "keyword" | "finbert" | "ensemble" | "nim";

export interface SentimentResult {
  symbol: string;
  score: number;
  confidence: number;
  articleCount: number;
  scoredAt: string;
  lastUpdated: string;
  direction: "bullish" | "bearish" | "neutral";
  reasoning: string;
  catalysts: string[];
  timeHorizon: "intraday" | "swing" | "unclear";
  modelUsed: SentimentModelUsed;
  fallbackReason?: string;
}

const sentimentCache = new Map<
  string,
  { result: SentimentResult; timestamp: number }
>();

const claudeScoreCache = new Map<
  string,
  { articleCount: number; result: SentimentResult; timestamp: number }
>();

const finbertScoreCache = new Map<
  string,
  { digest: string; result: SentimentResult; timestamp: number }
>();

const claudeRequestTimestamps: number[] = [];

function analyzeText(text: string): { bullish: number; bearish: number } {
  const lowerText = text.toLowerCase();
  const words = lowerText.split(/\s+/);

  let bullish = 0;
  let bearish = 0;

  for (const word of words) {
    const cleanWord = word.replace(/[^a-z]/g, "");
    if (BULLISH_WORDS.has(cleanWord) || BULLISH_WORDS.has(word.replace(/\s+/g, ""))) bullish++;
    if (BEARISH_WORDS.has(cleanWord) || BEARISH_WORDS.has(word.replace(/\s+/g, ""))) bearish++;
  }

  let modifierBoost = 1;
  for (const mod of Array.from(STRONG_MODIFIERS)) {
    if (lowerText.includes(mod)) {
      modifierBoost = 1.5;
      break;
    }
  }

  return {
    bullish: bullish * modifierBoost,
    bearish: bearish * modifierBoost,
  };
}

export function analyzeSentiment(headline: string, summary: string): number {
  if (!headline && !summary) return 0;

  const headlineScore = analyzeText(headline);
  const summaryScore = analyzeText(summary);
  const totalBullish = headlineScore.bullish * 0.6 + summaryScore.bullish * 0.4;
  const totalBearish = headlineScore.bearish * 0.6 + summaryScore.bearish * 0.4;
  const totalMentions = totalBullish + totalBearish;

  if (totalMentions === 0) return 0;

  const rawScore = (totalBullish - totalBearish) / totalMentions;
  if (totalMentions < 2) {
    return Math.max(-1, Math.min(1, rawScore * 0.7));
  }
  return Math.max(-1, Math.min(1, rawScore));
}

function roundScore(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function resolveDirection(score: number): "bullish" | "bearish" | "neutral" {
  if (score > 0.15) return "bullish";
  if (score < -0.15) return "bearish";
  return "neutral";
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function getValidatedProvider(): "auto" | "finbert" | "claude" | "keyword" {
  return SENTIMENT_PROVIDER === "finbert" ||
    SENTIMENT_PROVIDER === "claude" ||
    SENTIMENT_PROVIDER === "keyword"
    ? SENTIMENT_PROVIDER
    : "auto";
}

function getSentimentCacheNamespace(): string {
  return [
    getValidatedProvider(),
    process.env.NIM_ENABLED === "false" || process.env.NIM_ENABLED === "0"
      ? "nim-off"
      : process.env.NIM_API_KEY?.trim() && process.env.NIM_API_KEY.trim() !== "your_nvidia_nim_api_key_here"
        ? "nim"
        : "no-nim",
    HF_API_KEY ? "hf" : "no-hf",
    process.env.ANTHROPIC_API_KEY?.trim() ? "claude" : "no-claude",
    FINBERT_MODEL_ID,
  ].join(":");
}

function buildKeywordSentiment(
  symbol: string,
  articles: NewsItem[],
  fallbackReason?: string,
): SentimentResult {
  const nowTimestamp = Math.floor(Date.now() / 1000);
  let weightedScoreSum = 0;
  let totalWeight = 0;

  for (const article of articles) {
    const sentiment = analyzeSentiment(article.headline, article.summary);
    const articleAgeSeconds = Math.max(0, nowTimestamp - (article.datetime || nowTimestamp));
    const timeWeight = Math.max(0.3, 1 - articleAgeSeconds / (3 * 24 * 60 * 60));
    weightedScoreSum += sentiment * timeWeight;
    totalWeight += timeWeight;
  }

  const avgScore = totalWeight > 0 ? weightedScoreSum / totalWeight : 0;
  const confidence = articles.length > 0 ? Math.min(1, articles.length / 10) : 0;
  const scoredAt = new Date().toISOString();
  const score = roundScore(avgScore);

  return {
    symbol,
    score,
    confidence: roundScore(confidence),
    articleCount: articles.length,
    scoredAt,
    lastUpdated: scoredAt,
    direction: resolveDirection(score),
    reasoning:
      articles.length === 0
        ? "No recent articles were available for scoring."
        : `Keyword sentiment derived from ${articles.length} recent article${articles.length === 1 ? "" : "s"}.`,
    catalysts: [],
    timeHorizon: "unclear",
    modelUsed: "keyword",
    fallbackReason,
  };
}

function pruneClaudeRateWindow(now: number): void {
  while (claudeRequestTimestamps.length > 0 && now - claudeRequestTimestamps[0]! >= 60_000) {
    claudeRequestTimestamps.shift();
  }
}

function reserveClaudeCapacity(): void {
  const now = Date.now();
  pruneClaudeRateWindow(now);
  if (claudeRequestTimestamps.length >= CLAUDE_SENTIMENT_RPM) {
    throw new Error("claude_rate_limit");
  }
  claudeRequestTimestamps.push(now);
}

function extractStructuredText(payload: any): string {
  if (!payload || !Array.isArray(payload.content)) return "";
  const textPart = payload.content.find((part: any) => part?.type === "text");
  return typeof textPart?.text === "string" ? textPart.text : "";
}

function parseClaudeJson(text: string): any {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("empty_claude_response");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("invalid_claude_json");
  }
}

function buildNimSentimentPrompt(symbol: string, articles: NewsItem[]): string {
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

async function scoreWithNim(symbol: string, articles: NewsItem[]): Promise<SentimentResult> {
  if (process.env.NIM_ENABLED === "false" || process.env.NIM_ENABLED === "0") {
    throw new Error("nim_disabled");
  }
  const apiKey = process.env.NIM_API_KEY?.trim() ?? "";
  if (!apiKey || apiKey === "your_nvidia_nim_api_key_here") {
    throw new Error("no_nim_api_key");
  }
  if (articles.length === 0) {
    throw new Error("no_articles");
  }

  const response = await nimClient.askModel(
    NIM_MODELS.SENTIMENT,
    "You are a financial news sentiment analyst. You must respond with ONLY a JSON object, no other text.",
    buildNimSentimentPrompt(symbol, articles),
    220,
  );
  if (!response) {
    throw new Error("empty_nim_response");
  }

  const parsed = parseClaudeJson(response);
  const score = roundScore(clamp(Number(parsed.score ?? 0), -1, 1));
  const confidence = roundScore(clamp(Number(parsed.confidence ?? 0), 0, 1));
  const scoredAt = new Date().toISOString();
  return {
    symbol,
    score,
    confidence,
    articleCount: articles.length,
    scoredAt,
    lastUpdated: scoredAt,
    direction: resolveDirection(score),
    reasoning:
      typeof parsed.reasoning === "string" && parsed.reasoning.trim().length > 0
        ? parsed.reasoning.trim().slice(0, 240)
        : `NIM Kimi analyzed ${Math.min(articles.length, 5)} recent headline${articles.length === 1 ? "" : "s"} for ${symbol}.`,
    catalysts: articles.slice(0, 3).map((article) => article.headline.slice(0, 100)),
    timeHorizon: articles.some((article) => Date.now() / 1000 - (article.datetime || 0) < 6 * 60 * 60)
      ? "intraday"
      : "swing",
    modelUsed: "nim",
  };
}

async function readProviderErrorType(response: Response): Promise<string> {
  try {
    const payload = await response.json();
    const rawType =
      typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.error?.type === "string"
          ? payload.error.type
          : typeof payload?.message === "string"
            ? payload.message
            : "error";
    return rawType
      .toLowerCase()
      .replace(/[^a-z0-9_ -]/g, "")
      .replace(/\s+/g, "_")
      .slice(0, 80) || "error";
  } catch {
    return "error";
  }
}

async function persistSentiment(result: SentimentResult, userId: number): Promise<void> {
  try {
    await storage.saveSentiment({
      symbol: result.symbol,
      score: result.score,
      confidence: result.confidence,
      articleCount: result.articleCount,
      direction: result.direction,
      reasoning: result.reasoning,
      catalysts: JSON.stringify(result.catalysts ?? []),
      timeHorizon: result.timeHorizon,
      modelUsed: result.modelUsed,
      timestamp: result.scoredAt,
      userId,
    }, userId);
  } catch (error) {
    console.warn(`[SENTIMENT] Failed to persist sentiment for ${result.symbol}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function buildArticleText(article: NewsItem): string {
  const summary = article.summary?.trim() ? ` ${article.summary.trim()}` : "";
  return `${article.headline.trim()}.${summary}`.slice(0, 1_000);
}

function buildArticleDigest(articles: NewsItem[]): string {
  const input = articles
    .slice(0, FINBERT_MAX_ARTICLES)
    .map((article) => `${article.datetime ?? 0}|${article.headline}|${article.summary ?? ""}`)
    .join("\n");
  return createHash("sha256").update(input).digest("hex");
}

function buildFinbertCacheSubject(symbol: string, digest: string): string {
  const modelHash = createHash("sha1").update(FINBERT_MODEL_ID).digest("hex").slice(0, 12);
  return `${symbol}:${modelHash}:${digest}`;
}

function parseFinbertScores(raw: any): Array<Array<{ label: string; score: number }>> {
  if (raw?.error) {
    throw new Error(String(raw.error));
  }
  if (!Array.isArray(raw)) {
    throw new Error("invalid_finbert_response");
  }
  const nested = Array.isArray(raw[0]) ? raw : [raw];
  return nested.map((row) => {
    if (!Array.isArray(row)) return [];
    return row
      .map((item) => ({
        label: String(item?.label ?? "").toLowerCase(),
        score: Number(item?.score ?? 0),
      }))
      .filter((item) => item.label && Number.isFinite(item.score));
  });
}

function scoreFinbertRows(rows: Array<Array<{ label: string; score: number }>>, articles: NewsItem[]) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  let weightedScoreSum = 0;
  let confidenceSum = 0;
  let totalWeight = 0;
  const catalysts: string[] = [];

  rows.forEach((row, index) => {
    const article = articles[index];
    const positive = row.find((item) => item.label.includes("positive"))?.score ?? 0;
    const negative = row.find((item) => item.label.includes("negative"))?.score ?? 0;
    const articleScore = clamp(positive - negative, -1, 1);
    const articleAgeSeconds = Math.max(0, nowSeconds - (article?.datetime || nowSeconds));
    const timeWeight = Math.max(0.35, 1 - articleAgeSeconds / (3 * 24 * 60 * 60));
    weightedScoreSum += articleScore * timeWeight;
    confidenceSum += Math.abs(articleScore) * timeWeight;
    totalWeight += timeWeight;
    if (article && Math.abs(articleScore) >= 0.25 && catalysts.length < 4) {
      catalysts.push(article.headline.slice(0, 100));
    }
  });

  const score = totalWeight > 0 ? weightedScoreSum / totalWeight : 0;
  const evidenceBoost = Math.min(1, rows.length / Math.max(1, Math.min(FINBERT_MAX_ARTICLES, 6)));
  const confidence = clamp((totalWeight > 0 ? confidenceSum / totalWeight : 0) * evidenceBoost, 0, 1);
  return {
    score: roundScore(score),
    confidence: roundScore(confidence),
    catalysts,
  };
}

async function scoreWithFinbert(
  symbol: string,
  articles: NewsItem[],
  userId: number,
): Promise<SentimentResult> {
  if (!HF_API_KEY) {
    throw new Error("no_huggingface_api_key");
  }
  if (articles.length === 0) {
    throw new Error("no_articles");
  }

  const selectedArticles = articles.slice(0, FINBERT_MAX_ARTICLES);
  const digest = buildArticleDigest(selectedArticles);
  const memoryCacheKey = `${userId}:${FINBERT_MODEL_ID}:${symbol}`;
  const now = Date.now();
  const cached = finbertScoreCache.get(memoryCacheKey);
  if (cached && cached.digest === digest && now - cached.timestamp < FINBERT_CACHE_TTL_MS) {
    return {
      ...cached.result,
      scoredAt: new Date().toISOString(),
      lastUpdated: new Date().toISOString(),
    };
  }

  const cacheSubject = buildFinbertCacheSubject(symbol, digest);
  const persisted = await getCachedJson<SentimentResult>({
    userId,
    kind: "sentiment",
    provider: "finbert",
    subjectKey: cacheSubject,
  });
  if (persisted && isCacheFresh(persisted.expiresAt)) {
    const scoredAt = new Date().toISOString();
    const result = {
      ...persisted.data,
      scoredAt,
      lastUpdated: scoredAt,
    };
    finbertScoreCache.set(memoryCacheKey, { digest, result, timestamp: now });
    return result;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FINBERT_TIMEOUT_MS);
  try {
    const response = await fetch(`${HF_INFERENCE_BASE_URL}/${FINBERT_MODEL_ID}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${HF_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        inputs: selectedArticles.map(buildArticleText),
        options: { wait_for_model: false },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`huggingface_${response.status}_${await readProviderErrorType(response)}`);
    }

    const rows = parseFinbertScores(await response.json());
    const scored = scoreFinbertRows(rows, selectedArticles);
    const scoredAt = new Date().toISOString();
    const result: SentimentResult = {
      symbol,
      score: scored.score,
      confidence: scored.confidence,
      articleCount: articles.length,
      scoredAt,
      lastUpdated: scoredAt,
      direction: resolveDirection(scored.score),
      reasoning: `FinBERT scored ${selectedArticles.length} recent finance article${selectedArticles.length === 1 ? "" : "s"} for ${symbol}.`,
      catalysts: scored.catalysts,
      timeHorizon: selectedArticles.some((article) => Date.now() / 1000 - (article.datetime || 0) < 6 * 60 * 60)
        ? "intraday"
        : "swing",
      modelUsed: "finbert",
    };

    finbertScoreCache.set(memoryCacheKey, { digest, result, timestamp: now });
    await setCachedJson({
      userId,
      kind: "sentiment",
      provider: "finbert",
      subjectKey: cacheSubject,
      payload: result,
      ttlMs: FINBERT_CACHE_TTL_MS,
      sourceVersion: FINBERT_MODEL_ID,
    });
    return result;
  } finally {
    clearTimeout(timer);
  }
}

async function scoreWithClaude(symbol: string, articles: NewsItem[]): Promise<SentimentResult> {
  const cached = claudeScoreCache.get(symbol);
  const now = Date.now();
  if (cached && cached.articleCount === articles.length && now - cached.timestamp < CLAUDE_CACHE_TTL_MS) {
    return {
      ...cached.result,
      scoredAt: new Date().toISOString(),
      lastUpdated: new Date().toISOString(),
    };
  }

  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    throw new Error("no_api_key");
  }

  reserveClaudeCapacity();

  const digest = articles
    .slice(0, 5)
    .map((article) => {
      const summary = article.summary?.split(/[.!?]/)[0]?.trim() ?? "";
      return `- ${article.headline}${summary ? `: ${summary.slice(0, 120)}` : ""}`;
    })
    .join("\n");

  const prompt = `You are a quantitative trading sentiment analyst. Analyze the following news for ${symbol} and return a structured JSON verdict.

News digest:
${digest}

Return ONLY valid JSON in this exact shape, no other text:
{
  "direction": "bullish" | "bearish" | "neutral",
  "score": <float from -1.0 to 1.0>,
  "confidence": <float from 0.0 to 1.0>,
  "reasoning": "<one sentence explaining the verdict>",
  "catalysts": ["<factor1>", "<factor2>"],
  "timeHorizon": "intraday" | "swing" | "unclear"
}

Rules:
- score > 0.3 means meaningfully bullish
- score < -0.3 means meaningfully bearish
- confidence < 0.4 means the news is ambiguous or contradictory
- catalysts should be specific (e.g. "earnings beat", "product recall", "analyst upgrade")
- timeHorizon is your best read on how long the sentiment is likely to matter`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    throw new Error(`anthropic_${response.status}`);
  }

  const payload = await response.json();
  const parsed = parseClaudeJson(extractStructuredText(payload));
  const scoredAt = new Date().toISOString();
  const result: SentimentResult = {
    symbol,
    score: roundScore(clamp(Number(parsed.score ?? 0), -1, 1)),
    confidence: roundScore(clamp(Number(parsed.confidence ?? 0), 0, 1)),
    articleCount: articles.length,
    scoredAt,
    lastUpdated: scoredAt,
    direction:
      parsed.direction === "bullish" || parsed.direction === "bearish" || parsed.direction === "neutral"
        ? parsed.direction
        : resolveDirection(Number(parsed.score ?? 0)),
    reasoning: typeof parsed.reasoning === "string" && parsed.reasoning.trim().length > 0
      ? parsed.reasoning.trim()
      : `Claude analyzed ${articles.length} recent article${articles.length === 1 ? "" : "s"} for ${symbol}.`,
    catalysts: Array.isArray(parsed.catalysts)
      ? parsed.catalysts.filter((item: unknown): item is string => typeof item === "string").slice(0, 4)
      : [],
    timeHorizon:
      parsed.timeHorizon === "intraday" || parsed.timeHorizon === "swing" || parsed.timeHorizon === "unclear"
        ? parsed.timeHorizon
        : "unclear",
    modelUsed: "claude",
  };

  claudeScoreCache.set(symbol, { articleCount: articles.length, result, timestamp: now });
  return result;
}

export async function scoreSentiment(
  symbol: string,
  articles: NewsItem[],
  userId = 1,
): Promise<SentimentResult> {
  const provider = getValidatedProvider();
  let upstreamFallbackReason: string | undefined;
  if (provider === "keyword") {
    const keyword = buildKeywordSentiment(symbol, articles, "provider_keyword");
    await persistSentiment(keyword, userId);
    return keyword;
  }

  if (provider === "auto") {
    try {
      const result = await scoreWithNim(symbol, articles);
      await persistSentiment(result, userId);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== "nim_disabled" && message !== "no_nim_api_key") {
        console.warn(`[SENTIMENT] NIM scoring failed for ${symbol}, falling back: ${message}`);
      }
      upstreamFallbackReason = `nim_failed:${message}`;
    }
  }

  if (provider === "finbert" || (provider === "auto" && HF_API_KEY)) {
    try {
      const result = await scoreWithFinbert(symbol, articles, userId);
      if (upstreamFallbackReason) {
        result.fallbackReason = upstreamFallbackReason;
      }
      await persistSentiment(result, userId);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[SENTIMENT] FinBERT scoring failed for ${symbol}, falling back: ${message}`);
      upstreamFallbackReason = upstreamFallbackReason
        ? `${upstreamFallbackReason};finbert_failed:${message}`
        : `finbert_failed:${message}`;
      if (provider === "finbert" || !process.env.ANTHROPIC_API_KEY?.trim()) {
        const keyword = buildKeywordSentiment(symbol, articles, message);
        await persistSentiment(keyword, userId);
        return keyword;
      }
    }
  }

  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    const keyword = buildKeywordSentiment(symbol, articles, "no_sentiment_model_api_key");
    await persistSentiment(keyword, userId);
    return keyword;
  }

  try {
    const result = await scoreWithClaude(symbol, articles);
    if (upstreamFallbackReason) {
      result.fallbackReason = upstreamFallbackReason;
      result.reasoning = `${result.reasoning} Fallback note: ${upstreamFallbackReason}.`;
    }
    await persistSentiment(result, userId);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[SENTIMENT] Claude scoring failed for ${symbol}, falling back to keyword: ${message}`);
    const keyword = buildKeywordSentiment(symbol, articles, message);
    await persistSentiment(keyword, userId);
    return keyword;
  }
}

export async function getSymbolSentiment(
  symbol: string,
  userId = 1,
  options: { forceRefresh?: boolean } = {},
): Promise<SentimentResult> {
  const cacheKey = `${userId}:${getSentimentCacheNamespace()}:${symbol}`;
  const now = Date.now();
  const cached = sentimentCache.get(cacheKey);
  if (!options.forceRefresh && cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  const news = await fetchRecentNews(symbol, 3);
  const result = await scoreSentiment(symbol, news, userId);
  sentimentCache.set(cacheKey, { result, timestamp: now });
  return result;
}

export async function getBatchSentiment(
  symbols: string[],
  userId = 1,
): Promise<Record<string, SentimentResult>> {
  const results: Record<string, SentimentResult> = {};
  for (const symbol of symbols) {
    results[symbol] = await getSymbolSentiment(symbol, userId);
  }
  return results;
}

export function isSentimentAligned(
  sentimentScore: number,
  tradeDirection: "buy" | "sell",
  minConfidence: number = 0.3,
): boolean {
  if (Math.abs(sentimentScore) < minConfidence) return true;
  if (tradeDirection === "buy") {
    return sentimentScore > -0.3;
  }
  return sentimentScore < 0.3;
}
