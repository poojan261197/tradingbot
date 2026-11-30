import type { HistoricalBar } from "../backtest/types";

export interface DailyBarContinuityReport {
  expectedWeekdays: number;
  observedDays: number;
  missingDays: number;
  missingByMonth: Array<{ month: string; expected: number; observed: number; missing: number }>;
  longGaps: Array<{ start: string; end: string; calendarDays: number }>;
  isContinuous: boolean;
}

function ymd(value: string): string {
  return value.slice(0, 10);
}

function weekdayDates(startIso: string, endIso: string): string[] {
  const start = new Date(`${ymd(startIso)}T00:00:00.000Z`);
  const end = new Date(`${ymd(endIso)}T00:00:00.000Z`);
  const dates: string[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

/**
 * We validate each month separately: US holidays can remove a few weekdays,
 * but cannot explain a multi-week silent provider truncation.
 */
export function assessDailyBarContinuity(
  bars: Array<Pick<HistoricalBar, "t">>,
  startIso: string,
  endIso: string,
): DailyBarContinuityReport {
  const observed = new Set(bars.map((bar) => ymd(bar.t)));
  const expected = weekdayDates(startIso, endIso);
  const byMonth = new Map<string, { expected: number; observed: number }>();
  for (const day of expected) {
    const month = day.slice(0, 7);
    const summary = byMonth.get(month) ?? { expected: 0, observed: 0 };
    summary.expected += 1;
    if (observed.has(day)) summary.observed += 1;
    byMonth.set(month, summary);
  }
  const missingByMonth = Array.from(byMonth.entries()).map(([month, summary]) => ({
    month,
    expected: summary.expected,
    observed: summary.observed,
    missing: summary.expected - summary.observed,
  }));
  const sorted = Array.from(observed).sort();
  const longGaps: DailyBarContinuityReport["longGaps"] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = new Date(`${sorted[index - 1]}T00:00:00.000Z`).getTime();
    const current = new Date(`${sorted[index]}T00:00:00.000Z`).getTime();
    const calendarDays = Math.round((current - previous) / 86_400_000);
    if (calendarDays > 7) longGaps.push({ start: sorted[index - 1]!, end: sorted[index]!, calendarDays });
  }
  const missingDays = expected.filter((day) => !observed.has(day)).length;
  return {
    expectedWeekdays: expected.length,
    observedDays: observed.size,
    missingDays,
    missingByMonth,
    longGaps,
    isContinuous: longGaps.length === 0 && missingByMonth.every((month) => month.missing <= 3),
  };
}

export interface DailyCloseComparison {
  overlappingDays: number;
  comparedDays: number;
  maxDifferencePct: number;
  divergenceDays: Array<{ date: string; primaryClose: number; secondaryClose: number; differencePct: number }>;
}

export function compareDailyCloses(
  primary: Array<Pick<HistoricalBar, "t" | "c">>,
  secondary: Array<Pick<HistoricalBar, "t" | "c">>,
  warnThresholdPct = 0.005,
): DailyCloseComparison {
  const secondaryByDay = new Map(secondary.map((bar) => [ymd(bar.t), bar.c]));
  const divergenceDays: DailyCloseComparison["divergenceDays"] = [];
  let comparedDays = 0;
  let maxDifferencePct = 0;
  for (const bar of primary) {
    const other = secondaryByDay.get(ymd(bar.t));
    if (other == null || !Number.isFinite(other) || other === 0 || !Number.isFinite(bar.c)) continue;
    const differencePct = Math.abs(bar.c - other) / Math.abs(other);
    comparedDays += 1;
    maxDifferencePct = Math.max(maxDifferencePct, differencePct);
    if (differencePct > warnThresholdPct) {
      divergenceDays.push({ date: ymd(bar.t), primaryClose: bar.c, secondaryClose: other, differencePct });
    }
  }
  return {
    overlappingDays: comparedDays,
    comparedDays,
    maxDifferencePct,
    divergenceDays,
  };
}
