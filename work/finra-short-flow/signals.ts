type Observation = {
  decisionDate: string; observedDate: string; shortVolume: number; totalVolume: number;
  members: number; matched: number; fileSha256: string;
};
export type FinraSource = {
  membershipSha256: string; expected: number; observations: Observation[];
  failures: { decisionDate: string; observedDate: string; reason: string }[];
};

export function finraSignals(source: FinraSource, dates: string[], weeks: {date: string; start: number}[],
  weightsFor: (symbol: string) => number[]) {
  const monday = (day: string) => {
    const d = new Date(day + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
  };
  const expected = dates.flatMap((day, i) => day >= "2019-07-01" &&
    (day === "2020-01-02" || day === "2026-01-02" || monday(day) !== monday(dates[i - 1])) ? [i] : []);
  const byDate = new Map(source.observations.map(row => [row.decisionDate, row]));
  const failures = new Map(source.failures.map(row => [row.decisionDate, row]));
  if (source.expected !== expected.length || byDate.size !== source.observations.length ||
    failures.size !== source.failures.length || byDate.size + failures.size !== expected.length) throw Error("Source schedule mismatch");
  const records = expected.map(i => {
    const day = dates[i], preceding = dates[i - 1];
    const row = byDate.get(day), failure = failures.get(day);
    if (!!row === !!failure || (row ?? failure)?.observedDate !== preceding) throw Error("Invalid date " + day);
    if (!row) return { day, observed: preceding, ratio: null };
    if (!(Number.isFinite(row.shortVolume) && Number.isFinite(row.totalVolume) &&
        row.shortVolume >= 0 && row.totalVolume > 0 && row.shortVolume <= row.totalVolume &&
        row.members > 0 && row.matched > 0 && row.matched <= row.members &&
        /^[a-f0-9]{64}$/.test(row.fileSha256))) throw Error("Invalid FINRA observation " + day);
    return { day, observed: preceding, ratio: row.matched / row.members >= .98 ? row.shortVolume / row.totalVolume : null };
  });
  const indices = new Map(records.map((row, i) => [row.day, i]));
  const signals = weeks.map(week => {
    const i = indices.get(week.date);
    if (i == null) throw Error("No decision date " + week.date);
    const current = records[i];
    const prior = records.slice(Math.max(0, i - 26), i).map(row => row.ratio);
    const valid = current.ratio != null && prior.length === 26 && prior.every(x => x != null);
    const sorted = valid ? (prior as number[]).sort((a,b) => a-b) : [];
    const median = valid ? (sorted[12] + sorted[13]) / 2 : null;
    const selected = valid && current.ratio! >= median! ? "IEF" : "SPY";
    return { date: week.date, observed: current.observed, ratio: current.ratio, median,
      fallback: !valid, selected, weights: weightsFor(selected) };
  });
  return { signals, audit: { membershipSha256: source.membershipSha256, expected: source.expected,
    validSamples: records.filter(r => r.ratio != null).length, sourceFailures: source.failures.length } };
}
