// ============================================================
// SENTIMENT SCORER - Claude-backed sentiment analysis with
// keyword fallback. External consumers still use
// getSymbolSentiment/getBatchSentiment/isSentimentAligned.
// ============================================================

import { storage } from "../storage";
import { fetchRecentNews, getSentimentTtlMs, type NewsItem } from "./news-aggregator.js";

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
const ANTHROPIC_MODEL = "claude-haiku-4-5-20251001";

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
  modelUsed: "claude" | "keyword";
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
  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    const keyword = buildKeywordSentiment(symbol, articles, "no_api_key");
    await persistSentiment(keyword, userId);
    return keyword;
  }

  try {
    const result = await scoreWithClaude(symbol, articles);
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

export async function getSymbolSentiment(symbol: string, userId = 1): Promise<SentimentResult> {
  const cacheKey = `${userId}:${symbol}`;
  const now = Date.now();
  const cached = sentimentCache.get(cacheKey);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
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
