import * as alpaca from "./alpaca-client";

/** OCC-style symbol e.g. AAPL260327P00240000 (root is letters only for watchlist names). */
export function parseOccOptionSymbol(symbol: string): {
  root: string;
  expDate: Date;
  callPut: "C" | "P";
  strike: number;
} | null {
  const m = symbol.match(/^([A-Za-z]+)(\d{6})([CP])(\d{8})$/);
  if (!m) return null;
  const [, root, yymmdd, cp, strikeStr] = m;
  const yy = parseInt(yymmdd.slice(0, 2), 10);
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  const month = parseInt(yymmdd.slice(2, 4), 10) - 1;
  const day = parseInt(yymmdd.slice(4, 6), 10);
  const expDate = new Date(Date.UTC(year, month, day));
  const strike = parseInt(strikeStr, 10) / 1000;
  if (cp !== "C" && cp !== "P") return null;
  return { root, expDate, callPut: cp, strike };
}

function utcYmd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

export interface PickedOption {
  occSymbol: string;
  premium: number;
  strike: number;
  expiration: Date;
}

/**
 * Nearest expiration (min DTE in range), then strike closest to underlying spot.
 * Only considers contracts with a usable mid price.
 */
export async function pickClosestAtmOption(
  underlying: string,
  spot: number,
  right: "call" | "put",
  maxCostPerContract?: number,
): Promise<PickedOption | null> {
  if (spot <= 0) return null;

  const maxDte = parseInt(process.env.OPTIONS_MAX_DTE || "60", 10);
  const today = new Date();
  const todayStr = utcYmd(today);
  const maxStr = utcYmd(addDays(today, maxDte));
  const type = right === "call" ? "call" : "put";

  let snapshots: Record<string, alpaca.OptionSnapshot>;
  try {
    snapshots = await alpaca.fetchOptionChain(underlying, {
      expiration_date_gte: todayStr,
      expiration_date_lte: maxStr,
      type,
      strike_price_gte: spot * 0.5,
      strike_price_lte: spot * 1.5,
    });
  } catch (e) {
    console.error(`[options] chain fetch failed for ${underlying}:`, e);
    return null;
  }

  type Cand = { occSymbol: string; exp: Date; strike: number; premium: number };
  const candidates: Cand[] = [];

  for (const occSymbol of Object.keys(snapshots)) {
    const parsed = parseOccOptionSymbol(occSymbol);
    if (!parsed) continue;
    const wantCp = right === "call" ? "C" : "P";
    if (parsed.callPut !== wantCp) continue;
    const premium = alpaca.optionMidPrice(snapshots[occSymbol]);
    if (premium == null || premium <= 0) continue;
    candidates.push({
      occSymbol,
      exp: parsed.expDate,
      strike: parsed.strike,
      premium,
    });
  }

  if (candidates.length === 0) return null;

  const affordable = maxCostPerContract && maxCostPerContract > 0
    ? candidates.filter((c) => c.premium * 100 <= maxCostPerContract)
    : candidates;
  const pool = affordable.length > 0 ? affordable : candidates;

  const minExpMs = Math.min(...pool.map((c) => c.exp.getTime()));
  const atNearestExp = pool.filter((c) => c.exp.getTime() === minExpMs);

  let best = atNearestExp[0]!;
  let bestDist = Math.abs(best.strike - spot);
  for (const c of atNearestExp) {
    const d = Math.abs(c.strike - spot);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }

  return {
    occSymbol: best.occSymbol,
    premium: best.premium,
    strike: best.strike,
    expiration: best.exp,
  };
}
