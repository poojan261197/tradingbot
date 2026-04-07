const FINNHUB_BASE_URL = "https://finnhub.io/api/v1";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EARNINGS_GUARD_HOURS = Math.max(1, parseInt(process.env.EARNINGS_GUARD_HOURS ?? "24", 10));

type EarningsGuardResult = {
  blocked: boolean;
  earningsDate?: string;
  reason?: string;
};

const earningsRiskCache = new Map<
  string,
  { timestamp: number; result: EarningsGuardResult }
>();

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function normalizeSymbol(symbol: string): string {
  return symbol.replace(/[^A-Z./-]/gi, "").toUpperCase();
}

export async function isEarningsRisk(
  symbol: string,
  finnhubKey: string,
): Promise<EarningsGuardResult> {
  if (!finnhubKey?.trim()) {
    return { blocked: false, reason: "no_finnhub_key" };
  }

  const normalized = normalizeSymbol(symbol);
  const cached = earningsRiskCache.get(normalized);
  const now = Date.now();
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.result;
  }

  const from = isoDate(new Date());
  const to = isoDate(new Date(now + Math.max(24, EARNINGS_GUARD_HOURS * 2) * 60 * 60 * 1000));
  const url = `${FINNHUB_BASE_URL}/calendar/earnings?from=${from}&to=${to}&symbol=${encodeURIComponent(normalized)}&token=${encodeURIComponent(finnhubKey.trim())}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      const result = { blocked: false, reason: `calendar_http_${response.status}` };
      earningsRiskCache.set(normalized, { timestamp: now, result });
      return result;
    }

    const payload = await response.json() as { earningsCalendar?: Array<{ date?: string; symbol?: string }> };
    const events = Array.isArray(payload.earningsCalendar) ? payload.earningsCalendar : [];
    const upcoming = events
      .filter((event) => (event.symbol ?? normalized).toUpperCase() === normalized && typeof event.date === "string")
      .map((event) => event.date!)
      .sort();

    if (upcoming.length === 0) {
      const result = { blocked: false };
      earningsRiskCache.set(normalized, { timestamp: now, result });
      return result;
    }

    const nextDate = upcoming[0]!;
    const nextEventMs = new Date(`${nextDate}T00:00:00Z`).getTime();
    const hoursUntil = (nextEventMs - now) / (60 * 60 * 1000);
    const blocked = hoursUntil <= EARNINGS_GUARD_HOURS;
    const result = {
      blocked,
      earningsDate: nextDate,
      reason: blocked ? `earnings_within_${EARNINGS_GUARD_HOURS}h` : undefined,
    };
    earningsRiskCache.set(normalized, { timestamp: now, result });
    return result;
  } catch (error) {
    const result = {
      blocked: false,
      reason: error instanceof Error ? error.message : String(error),
    };
    earningsRiskCache.set(normalized, { timestamp: now, result });
    return result;
  }
}
