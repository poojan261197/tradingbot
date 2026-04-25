// ============================================================
// NEWS AGGREGATOR - Finnhub API Integration
// Fetches company news for sentiment analysis
// ============================================================

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY?.trim();
const FINNHUB_BASE_URL = "https://finnhub.io/api/v1";
const SENTIMENT_TTL_MINUTES = Math.max(5, parseInt(process.env.SENTIMENT_TTL_MINUTES ?? "20", 10));
const SENTIMENT_BATCH_SIZE = Math.max(1, parseInt(process.env.SENTIMENT_BATCH_SIZE ?? "5", 10));
const SENTIMENT_BATCH_DELAY_MS = Math.max(0, parseInt(process.env.SENTIMENT_BATCH_DELAY_MS ?? "2000", 10));

// Rate limiting: 60 calls/minute on free tier
let lastCallTime = 0;
const MIN_CALL_INTERVAL_MS = 1000; // 1 second between calls

export interface NewsItem {
  headline: string;
  source: string;
  url: string;
  summary: string;
  datetime: number; // Unix timestamp
  related: string[];
}

export function getSentimentTtlMs(): number {
  return SENTIMENT_TTL_MINUTES * 60_000;
}

export function getSentimentBatchSize(): number {
  return SENTIMENT_BATCH_SIZE;
}

export function getSentimentBatchDelayMs(): number {
  return SENTIMENT_BATCH_DELAY_MS;
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Rate limit helper - ensures we don't exceed 60 calls/minute
 */
async function rateLimit(): Promise<void> {
  const now = Date.now();
  const timeSinceLastCall = now - lastCallTime;
  if (timeSinceLastCall < MIN_CALL_INTERVAL_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, MIN_CALL_INTERVAL_MS - timeSinceLastCall)
    );
  }
  lastCallTime = Date.now();
}

/**
 * Fetch company news from Finnhub API
 * @param symbol - Stock symbol (e.g., "AAPL")
 * @param from - Start date (YYYY-MM-DD)
 * @param to - End date (YYYY-MM-DD)
 * @returns Array of news items
 */
export async function fetchCompanyNews(
  symbol: string,
  from: string,
  to: string
): Promise<NewsItem[]> {
  if (!FINNHUB_API_KEY) {
    console.warn("[news] FINNHUB_API_KEY not configured, skipping news fetch");
    return [];
  }

  await rateLimit();

  const url = `${FINNHUB_BASE_URL}/company-news?symbol=${encodeURIComponent(
    symbol
  )}&from=${from}&to=${to}&token=${FINNHUB_API_KEY}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      console.warn(
        `[news] Finnhub API error ${response.status} for ${symbol}`
      );
      return [];
    }

    const data = await response.json();
    if (!Array.isArray(data)) {
      console.warn(`[news] Unexpected response format for ${symbol}`);
      return [];
    }

    // Map Finnhub response to our NewsItem interface
    return data.map((item: any) => ({
      headline: item.headline || "",
      source: item.source || "",
      url: item.url || "",
      summary: item.summary || "",
      datetime: item.datetime || 0,
      related: item.related || [],
    }));
  } catch (error) {
    console.error(`[news] Failed to fetch news for ${symbol}:`, error);
    return [];
  }
}

/**
 * Fetch recent news for a symbol (last 7 days)
 * Convenience wrapper with automatic date calculation
 */
export async function fetchRecentNews(
  symbol: string,
  daysBack: number = 7
): Promise<NewsItem[]> {
  const to = new Date().toISOString().split("T")[0];
  const from = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];

  return fetchCompanyNews(symbol, from, to);
}

/**
 * Check if Finnhub API is configured
 */
export function isNewsApiConfigured(): boolean {
  return !!FINNHUB_API_KEY;
}

/**
 * Get API key hint for display ( masked )
 */
export function getNewsApiKeyHint(): string | null {
  if (!FINNHUB_API_KEY) return null;
  const k = FINNHUB_API_KEY;
  if (k.length <= 8) return "****";
  return `${k.slice(0, 4)}...${k.slice(-4)}`;
}
