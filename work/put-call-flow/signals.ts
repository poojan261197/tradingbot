type Observation = { decisionDate: string; observedDate: string; call: number; put: number;
  total: number; ratio: number; sha256: string; origin: "legacy" | "daily" };
export type PutCallSource = { expected: number; archiveSha256: string; observations: Observation[];
  failures: { decisionDate: string; observedDate: string; reason: string }[] };

export function putCallSignals(source: PutCallSource, dates: string[], weeks: { date: string; start: number }[],
  weightsFor: (symbol: string) => number[]) {
  const monday = (day: string) => {
    const d = new Date(day + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
  };
  const expected = dates.flatMap((day, i) => day >= "2012-07-02" &&
    (["2012-07-02", "2013-01-02", "2026-01-02"].includes(day) || monday(day) !== monday(dates[i - 1])) ? [i] : []);
  const observed = new Map(source.observations.map(row => [row.decisionDate, row]));
  const failures = new Map(source.failures.map(row => [row.decisionDate, row]));
  if (source.expected !== expected.length || observed.size !== source.observations.length ||
    failures.size !== source.failures.length || observed.size + failures.size !== expected.length ||
    !/^[a-f0-9]{64}$/.test(source.archiveSha256)) throw Error("Put/call schedule mismatch");
  const records = expected.map(i => {
    const day = dates[i], preceding = dates[i - 1], row = observed.get(day), failure = failures.get(day);
    if (!!row === !!failure || (row ?? failure)?.observedDate !== preceding) throw Error("Invalid put/call date " + day);
    if (!row) return { day, preceding, ratio: null };
    if (![row.call, row.put, row.total].every(Number.isSafeInteger) || row.call <= 0 || row.put < 0 ||
      row.total !== row.call + row.put || !Number.isFinite(row.ratio) || Math.abs(row.put / row.call - row.ratio) > .00500000001 ||
      !/^[a-f0-9]{64}$/.test(row.sha256) ||
      (preceding <= "2019-10-04" ? row.origin !== "legacy" || row.sha256 !== source.archiveSha256 : row.origin !== "daily")) {
      throw Error("Invalid put/call observation " + day);
    }
    return { day, preceding, ratio: row.ratio };
  });
  const indices = new Map(records.map((row, i) => [row.day, i]));
  const signals = weeks.map(week => {
    const i = indices.get(week.date);
    if (i == null) throw Error("Missing put/call decision " + week.date);
    const current = records[i], prior = records.slice(Math.max(0, i - 26), i).map(row => row.ratio);
    const valid = current.ratio != null && prior.length === 26 && prior.every(x => x != null);
    const sorted = valid ? (prior as number[]).sort((a, b) => a - b) : [];
    const median = valid ? (sorted[12] + sorted[13]) / 2 : null;
    const selected = !valid || current.ratio! > median! ? "SPY" : "IEF";
    return { date: week.date, observed: current.preceding, ratio: current.ratio, median,
      fallback: !valid, selected, weights: weightsFor(selected) };
  });
  return { signals, audit: { archiveSha256: source.archiveSha256, expected: source.expected,
    validSamples: source.observations.length, sourceFailures: source.failures.length,
    legacy: source.observations.filter(row => row.origin === "legacy").length } };
}
