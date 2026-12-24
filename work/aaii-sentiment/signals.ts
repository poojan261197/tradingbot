export type AaiiRow = { date: string; available: string; bullish: number; neutral: number; bearish: number; source: string };
export type AaiiSource = { sourceHashes: string[]; audit: { rows: number; overlap: number; added: number; maxOverlapError: number }; rows: AaiiRow[] };
const days = (later: string, earlier: string) => (Date.parse(later) - Date.parse(earlier)) / 86_400_000;

export function aaiiSignals(source: AaiiSource, weeks: { date: string }[], weightsFor: (symbol: string) => number[]) {
  const rows = source.rows;
  if (source.audit.rows !== rows.length || source.audit.overlap < 5 || source.audit.maxOverlapError > .00051 ||
      rows.some((row, i) => (i > 0 && rows[i - 1].date >= row.date) || days(row.available, row.date) < 1 ||
        ![row.bullish, row.neutral, row.bearish].every(x => Number.isFinite(x) && x >= 0 && x <= 1) ||
        Math.abs(row.bullish + row.neutral + row.bearish - 1) > .00200001)) {
    throw Error("Invalid AAII survey source");
  }
  const signals = weeks.map(week => {
    const available = rows.filter(row => row.available < week.date).slice(-56);
    const latest = available.at(-1);
    const valid = available.length === 56 && latest && days(week.date, latest.date) <= 10 &&
      available.every((row, i) => !i || days(row.date, available[i - 1].date) <= 10);
    const means = valid ? available.slice(3).map((_, i) => available.slice(i, i + 4)
      .reduce((sum, row) => sum + row.bullish - row.bearish, 0) / 4) : [];
    const reference = means.slice(0, -1).sort((a, b) => a - b);
    const cutoff = valid ? (reference[25] + reference[26]) / 2 : null;
    const mean = means.at(-1) ?? null;
    const selected = mean !== null && cutoff !== null && mean < cutoff ? "SPY" : "IEF";
    return { date: week.date, latestDate: latest?.date ?? null, latestAvailable: latest?.available ?? null,
      mean, cutoff, fallback: !valid, selected, weights: weightsFor(selected) };
  });
  return { signals, audit: source.audit };
}
