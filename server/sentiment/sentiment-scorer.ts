// ============================================================
// SENTIMENT SCORER - Keyword-based sentiment analysis
// Calculates sentiment score from news headlines and summaries
// Score range: -1 (very bearish) to +1 (very bullish)
// ============================================================

import { fetchRecentNews, type NewsItem } from "./news-aggregator.js";

// Bullish keywords (positive sentiment)
const BULLISH_WORDS = new Set([
  // Gains & Growth
  "surge",
  "surges",
  "surged",
  "rally",
  "rallies",
  "rallied",
  "jump",
  "jumps",
  "jumped",
  " soar",
  "soars",
  "soared",
  "rocket",
  "rockets",
  "rocketed",
  "moon",
  "breakout",
  "breaks out",
  // Strong performance
  "beats",
  "beat",
  "smash",
  "smashes",
  "crush",
  "crushes",
  "outperform",
  "outperforms",
  "exceed",
  "exceeds",
  "strong",
  "strength",
  "growth",
  "growing",
  "expand",
  "expansion",
  // Positive events
  "upgrade",
  "upgrades",
  "buy",
  "bullish",
  "positive",
  "optimistic",
  "confidence",
  "partnership",
  "deal",
  "contract",
  "acquisition",
  "merger",
  // Recovery
  "recover",
  "recovery",
  "bounce",
  "bounces",
  "rebound",
  "rebounds",
]);

// Bearish keywords (negative sentiment)
const BEARISH_WORDS = new Set([
  // Losses & Declines
  "drop",
  "drops",
  "dropped",
  "fall",
  "falls",
  "fell",
  "plunge",
  "plunges",
  "plunged",
  "crash",
  "crashes",
  "crashed",
  "collapse",
  "collapses",
  "slide",
  "slides",
  "sliding",
  "tank",
  "tanks",
  "tanked",
  "sink",
  "sinks",
  "sank",
  // Weak performance
  "miss",
  "misses",
  "missed",
  "underperform",
  "underperforms",
  "weak",
  "weakness",
  "decline",
  "declining",
  "slowdown",
  "stagnant",
  "struggle",
  "struggles",
  // Negative events
  "downgrade",
  "downgrades",
  "sell",
  "bearish",
  "negative",
  "pessimistic",
  "concern",
  "warning",
  "risk",
  "investigation",
  "lawsuit",
  "layoff",
  "layoffs",
  "cut",
  "cuts",
  // Volatility
  "volatility",
  "volatile",
  "uncertainty",
  "uncertain",
  "instability",
]);

// Weight modifiers (stronger sentiment)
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

/**
 * Count sentiment matches in text
 * Returns { bullish, bearish } counts with modifier weighting
 */
function analyzeText(text: string): { bullish: number; bearish: number } {
  const lowerText = text.toLowerCase();
  const words = lowerText.split(/\s+/);

  let bullish = 0;
  let bearish = 0;

  // Check for sentiment words
  for (const word of words) {
    const cleanWord = word.replace(/[^a-z]/g, "");
    if (BULLISH_WORDS.has(cleanWord) || BULLISH_WORDS.has(word)) {
      bullish++;
    }
    if (BEARISH_WORDS.has(cleanWord) || BEARISH_WORDS.has(word)) {
      bearish++;
    }
  }

  // Check for strong modifiers (apply 1.5x weight)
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

/**
 * Calculate sentiment score from headline and summary
 * @param headline - News headline
 * @param summary - News summary text
 * @returns Sentiment score (-1 to +1)
 */
export function analyzeSentiment(
  headline: string,
  summary: string
): number {
  if (!headline && !summary) return 0;

  // Weight: headlines matter more (0.6) than summary (0.4)
  const headlineWeight = 0.6;
  const summaryWeight = 0.4;

  const headlineScore = analyzeText(headline);
  const summaryScore = analyzeText(summary);

  // Calculate weighted sentiment
  const totalBullish =
    headlineScore.bullish * headlineWeight +
    summaryScore.bullish * summaryWeight;
  const totalBearish =
    headlineScore.bearish * headlineWeight +
    summaryScore.bearish * summaryWeight;

  const totalMentions = totalBullish + totalBearish;
  if (totalMentions === 0) return 0;

  // Normalize to -1 to +1 range
  const rawScore = (totalBullish - totalBearish) / totalMentions;

  // Apply dampening for single mentions (reduce noise)
  if (totalMentions < 2) {
    return rawScore * 0.7;
  }

  return Math.max(-1, Math.min(1, rawScore));
}

/**
 * Get aggregated sentiment for a symbol from recent news
 * @param symbol - Stock symbol
 * @returns Object with score and metadata
 */
export interface SentimentResult {
  symbol: string;
  score: number; // -1 to +1
  confidence: number; // 0 to 1 based on article count
  articleCount: number;
  lastUpdated: string;
}

/**
 * Cache for sentiment results (TTL: 5 minutes)
 */
const sentimentCache = new Map<
  string,
  { result: SentimentResult; timestamp: number }
>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Get cached sentiment or fetch fresh data
 */
export async function getSymbolSentiment(
  symbol: string
): Promise<SentimentResult> {
  const now = Date.now();
  const cached = sentimentCache.get(symbol);

  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  // Fetch recent news (last 3 days for speed)
  const news = await fetchRecentNews(symbol, 3);

  if (news.length === 0) {
    const result: SentimentResult = {
      symbol,
      score: 0,
      confidence: 0,
      articleCount: 0,
      lastUpdated: new Date().toISOString(),
    };
    sentimentCache.set(symbol, { result, timestamp: now });
    return result;
  }

  // Calculate weighted average sentiment
  // More recent articles get higher weight
  let weightedScoreSum = 0;
  let totalWeight = 0;

  const nowTimestamp = Math.floor(Date.now() / 1000);
  const threeDaysAgo = nowTimestamp - 3 * 24 * 60 * 60;

  for (const article of news) {
    const sentiment = analyzeSentiment(article.headline, article.summary);

    // Time decay: articles from today weight 1.0, 3 days ago weight 0.5
    const articleAge = nowTimestamp - article.datetime;
    const maxAge = threeDaysAgo - nowTimestamp;
    const timeWeight = Math.max(0.3, 1 - articleAge / maxAge);

    weightedScoreSum += sentiment * timeWeight;
    totalWeight += timeWeight;
  }

  const avgScore = totalWeight > 0 ? weightedScoreSum / totalWeight : 0;

  // Confidence based on article count (max at 10+ articles)
  const confidence = Math.min(1, news.length / 10);

  const result: SentimentResult = {
    symbol,
    score: Math.round(avgScore * 100) / 100, // Round to 2 decimals
    confidence: Math.round(confidence * 100) / 100,
    articleCount: news.length,
    lastUpdated: new Date().toISOString(),
  };

  sentimentCache.set(symbol, { result, timestamp: now });
  return result;
}

/**
 * Quick sentiment check for multiple symbols
 * Returns map of symbol to sentiment score
 */
export async function getBatchSentiment(
  symbols: string[]
): Promise<Record<string, SentimentResult>> {
  const results: Record<string, SentimentResult> = {};

  // Process sequentially to respect rate limits
  for (const symbol of symbols) {
    results[symbol] = await getSymbolSentiment(symbol);
  }

  return results;
}

/**
 * Check if sentiment aligns with trade direction
 * @param sentimentScore - Sentiment from getSymbolSentiment
 * @param tradeDirection - "buy" (bullish) or "sell" (bearish)
 * @returns true if sentiment supports the trade
 */
export function isSentimentAligned(
  sentimentScore: number,
  tradeDirection: "buy" | "sell",
  minConfidence: number = 0.3
): boolean {
  // Low confidence sentiment doesn't block trades
  if (Math.abs(sentimentScore) < minConfidence) {
    return true;
  }

  if (tradeDirection === "buy") {
    return sentimentScore > -0.3; // Allow slightly negative, block strongly negative
  } else {
    return sentimentScore < 0.3; // Allow slightly positive, block strongly positive
  }
}
