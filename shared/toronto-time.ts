/**
 * Display and logs use America/Toronto (Eastern — EST/EDT per DST), matching Toronto clocks.
 */
export const DISPLAY_TIMEZONE = "America/Toronto" as const;

function asDate(input: string | Date | number): Date {
  return input instanceof Date ? input : new Date(input);
}

/** Calendar date YYYY-MM-DD in Toronto (en-CA). */
export function torontoCalendarYmd(d: Date = new Date()): string {
  return d.toLocaleDateString("en-CA", { timeZone: DISPLAY_TIMEZONE });
}

/** Today's calendar date in Toronto (same format as torontoCalendarYmd). */
export function torontoTodayYmd(): string {
  return torontoCalendarYmd(new Date());
}

function torontoOffsetMinutesForApproximateUtc(date: Date): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: DISPLAY_TIMEZONE,
    timeZoneName: "shortOffset",
    hour: "2-digit",
  });
  const offsetLabel =
    formatter.formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? "GMT-5";
  const match = offsetLabel.match(/^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/i);
  if (!match) return -5 * 60;
  const sign = match[1] === "-" ? -1 : 1;
  const hours = parseInt(match[2] ?? "0", 10);
  const minutes = parseInt(match[3] ?? "0", 10);
  return sign * (hours * 60 + minutes);
}

function torontoMidnightUtc(dayYmd: string): Date {
  const [year, month, day] = dayYmd.split("-").map((part) => parseInt(part, 10));
  const approximateUtc = new Date(Date.UTC(year, month - 1, day, 5, 0, 0));
  const offsetMinutes = torontoOffsetMinutesForApproximateUtc(approximateUtc);
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - offsetMinutes * 60_000);
}

export function torontoDayUtcRange(dayYmd: string): { startIso: string; endIso: string } {
  const start = torontoMidnightUtc(dayYmd);
  const [year, month, day] = dayYmd.split("-").map((part) => parseInt(part, 10));
  const nextLocalMidnight = new Date(Date.UTC(year, month - 1, day + 1, 5, 0, 0));
  const nextDayYmd = torontoCalendarYmd(nextLocalMidnight);
  const end = torontoMidnightUtc(nextDayYmd);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

/**
 * Map an ISO timestamp to YYYY-MM-DD in Toronto (for day-bucketing signals/trades).
 */
export function torontoDateKeyFromIso(tsIso: string): string {
  const d = new Date(tsIso);
  if (Number.isNaN(d.getTime())) return "";
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = f.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const y = get("year");
  const m = get("month");
  const day = get("day");
  if (!y || !m || !day) return "";
  return `${y}-${m}-${day}`;
}

/** Validate YYYY-MM-DD for API ?day= */
export function isValidCalendarDayParam(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Date + time for UI (e.g. “market opens …”). */
export function formatTorontoDateTime(input: string | Date | number): string {
  const d = asDate(input);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    dateStyle: "medium",
    timeStyle: "short",
    hour12: true,
  });
}

/** Clock only; optional seconds (trades / signals tables). */
export function formatTorontoTime(
  input: string | Date | number,
  opts: { seconds?: boolean } = {},
): string {
  const d = asDate(input);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(opts.seconds ? { second: "2-digit" } : {}),
    hour12: true,
  });
}

/** Server / file log line prefix (Toronto local). */
export function formatTorontoLogTimestamp(d: Date = new Date()): string {
  return d.toLocaleString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}
