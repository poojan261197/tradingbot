import type {
  ExecutionCostProfileRow,
  PaperOrderTelemetryRow,
  PortfolioOptimizationHistoryRow,
  ResearchEventRow,
  ResearchMarketBarRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";

export type DataQualityStatus = "pass" | "warn" | "fail";

export interface DataQualityIssue {
  severity: DataQualityStatus;
  source: string;
  symbol?: string;
  timeframe?: string;
  code: string;
  message: string;
  range?: { start: string; end: string };
}

export interface DataQualitySourceStatus {
  source: string;
  status: DataQualityStatus;
  issues: DataQualityIssue[];
}

export interface DataQualitySymbolStatus {
  symbol: string;
  status: DataQualityStatus;
  issues: DataQualityIssue[];
  missingRanges: Array<{ start: string; end: string }>;
}

export interface DataQualityReport {
  generatedAt: string;
  status: DataQualityStatus;
  config: Required<DataQualityRunInput>;
  perSource: DataQualitySourceStatus[];
  perSymbol: DataQualitySymbolStatus[];
  missingDateRanges: Array<{ symbol: string; start: string; end: string }>;
  staleSources: string[];
  blockingReasons: string[];
  warningReasons: string[];
  issues: DataQualityIssue[];
  payload: {
    checkedSymbols: string[];
    checkedTimeframe: string;
    checkedSource: string;
    latestBars: Record<string, string | null>;
    macroEvents: number;
    eventCalendarEvents: number;
    executionCostProfileId: number | null;
    orderTelemetryRows: number;
  };
}

export interface DataQualityRunInput {
  symbols?: string[];
  timeframe?: string;
  source?: string;
  startIso?: string;
  endIso?: string;
  asOfIso?: string;
  maxBarStalenessMinutes?: number;
  maxMacroStalenessDays?: number;
  maxExecutionCostProfileAgeDays?: number;
  maxOrderTelemetryAgeDays?: number;
  maxPriceJumpPct?: number;
}

export interface DataQualityResult {
  row: PortfolioOptimizationHistoryRow;
  report: DataQualityReport;
}

export interface DataQualityStorage
  extends Pick<
    IStorage,
    | "getResearchMarketBars"
    | "getResearchEvents"
    | "getLatestExecutionCostProfile"
    | "listPaperOrderTelemetry"
    | "savePortfolioOptimizationHistory"
    | "getPortfolioOptimizationHistory"
  > {}

const DATA_QUALITY_METHOD = "research_data_quality";
const DEFAULT_SYMBOLS = ["AAPL", "MSFT", "NVDA", "SPY"];
const DEFAULT_TIMEFRAME = "5Min";
const DEFAULT_SOURCE = "alpaca";
const nyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function isoDaysAgo(days: number, asOfIso: string): string {
  return new Date(new Date(asOfIso).getTime() - days * 24 * 60 * 60_000).toISOString();
}

function normalizeInput(input: DataQualityRunInput = {}): Required<DataQualityRunInput> {
  const asOfIso = input.asOfIso ?? new Date().toISOString();
  return {
    symbols: (input.symbols?.length ? input.symbols : DEFAULT_SYMBOLS).map((symbol) => symbol.trim().toUpperCase()).filter(Boolean),
    timeframe: input.timeframe ?? DEFAULT_TIMEFRAME,
    source: input.source ?? DEFAULT_SOURCE,
    startIso: input.startIso ?? isoDaysAgo(30, asOfIso),
    endIso: input.endIso ?? asOfIso,
    asOfIso,
    maxBarStalenessMinutes: input.maxBarStalenessMinutes ?? 48 * 60,
    maxMacroStalenessDays: input.maxMacroStalenessDays ?? 45,
    maxExecutionCostProfileAgeDays: input.maxExecutionCostProfileAgeDays ?? 14,
    maxOrderTelemetryAgeDays: input.maxOrderTelemetryAgeDays ?? 14,
    maxPriceJumpPct: input.maxPriceJumpPct ?? 0.35,
  };
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function worstStatus(statuses: DataQualityStatus[]): DataQualityStatus {
  if (statuses.includes("fail")) return "fail";
  if (statuses.includes("warn")) return "warn";
  return "pass";
}

function minutesBetween(leftIso: string, rightIso: string): number | null {
  const left = new Date(leftIso).getTime();
  const right = new Date(rightIso).getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  return (right - left) / 60_000;
}

function timeframeMinutes(timeframe: string): number | null {
  const normalized = timeframe.trim().toLowerCase();
  if (normalized === "1day" || normalized === "1d" || normalized === "day") return 24 * 60;
  const match = normalized.match(/^(\d+)\s*min$/);
  if (match) return Number(match[1]);
  return null;
}

function marketSessionInfo(timestamp: string): { day: string; minutes: number } | null {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Map(nyFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  const hour = Number(parts.get("hour"));
  const minute = Number(parts.get("minute"));
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return {
    day: `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`,
    minutes: hour * 60 + minute,
  };
}

function isUnexpectedIntradayGap(previousTimestamp: string, timestamp: string, timeframe: string): boolean {
  const interval = timeframeMinutes(timeframe);
  if (interval == null || interval >= 24 * 60) return true;
  const previous = marketSessionInfo(previousTimestamp);
  const current = marketSessionInfo(timestamp);
  if (!previous || !current) return false;
  const regularSessionStart = 9 * 60 + 30;
  const regularSessionEnd = 16 * 60;
  return previous.day === current.day &&
    previous.minutes >= regularSessionStart && previous.minutes < regularSessionEnd &&
    current.minutes >= regularSessionStart && current.minutes < regularSessionEnd;
}

function issue(params: Omit<DataQualityIssue, "severity"> & { severity?: DataQualityStatus }): DataQualityIssue {
  return {
    severity: params.severity ?? "fail",
    source: params.source,
    symbol: params.symbol,
    timeframe: params.timeframe,
    code: params.code,
    message: params.message,
    range: params.range,
  };
}

export function analyzeResearchBars(params: {
  bars: ResearchMarketBarRow[];
  symbol: string;
  timeframe: string;
  source: string;
  startIso: string;
  endIso: string;
  asOfIso: string;
  maxBarStalenessMinutes: number;
  maxPriceJumpPct: number;
}): { issues: DataQualityIssue[]; missingRanges: Array<{ start: string; end: string }>; latestBar: string | null } {
  const issues: DataQualityIssue[] = [];
  const missingRanges: Array<{ start: string; end: string }> = [];
  const sorted = [...params.bars].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const interval = timeframeMinutes(params.timeframe);

  if (sorted.length === 0) {
    const range = { start: params.startIso, end: params.endIso };
    missingRanges.push(range);
    issues.push(issue({
      source: params.source,
      symbol: params.symbol,
      timeframe: params.timeframe,
      code: "missing_bars",
      message: `No OHLCV bars found for ${params.symbol} ${params.timeframe}.`,
      range,
    }));
    return { issues, missingRanges, latestBar: null };
  }

  const seen = new Set<string>();
  for (let index = 0; index < sorted.length; index += 1) {
    const bar = sorted[index]!;
    if (seen.has(bar.timestamp)) {
      issues.push(issue({
        source: params.source,
        symbol: params.symbol,
        timeframe: params.timeframe,
        code: "duplicate_bar",
        message: `Duplicate bar timestamp ${bar.timestamp}.`,
      }));
    }
    seen.add(bar.timestamp);

    if ([bar.open, bar.high, bar.low, bar.close, bar.volume].some((value) => !Number.isFinite(value) || value < 0)) {
      issues.push(issue({
        source: params.source,
        symbol: params.symbol,
        timeframe: params.timeframe,
        code: "non_positive_ohlcv",
        message: `Bar ${bar.timestamp} contains negative or non-finite OHLCV values.`,
      }));
    }
    if (bar.open <= 0 || bar.high <= 0 || bar.low <= 0 || bar.close <= 0) {
      issues.push(issue({
        source: params.source,
        symbol: params.symbol,
        timeframe: params.timeframe,
        code: "zero_price",
        message: `Bar ${bar.timestamp} contains zero or negative price values.`,
      }));
    }
    if (bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high)) {
      issues.push(issue({
        source: params.source,
        symbol: params.symbol,
        timeframe: params.timeframe,
        code: "invalid_ohlc_relationship",
        message: `Bar ${bar.timestamp} has impossible OHLC relationships.`,
      }));
    }
    const previous = sorted[index - 1];
    if (previous && previous.close > 0) {
      const jumpPct = Math.abs(bar.close - previous.close) / previous.close;
      if (jumpPct > params.maxPriceJumpPct) {
        issues.push(issue({
          severity: "warn",
          source: params.source,
          symbol: params.symbol,
          timeframe: params.timeframe,
          code: "extreme_price_jump",
          message: `Close jumped ${round(jumpPct * 100, 2)}% at ${bar.timestamp}.`,
        }));
      }
    }
    if (previous && interval != null) {
      const gapMinutes = minutesBetween(previous.timestamp, bar.timestamp);
      if (
        gapMinutes != null &&
        gapMinutes > interval * 1.75 &&
        isUnexpectedIntradayGap(previous.timestamp, bar.timestamp, params.timeframe)
      ) {
        const range = { start: previous.timestamp, end: bar.timestamp };
        missingRanges.push(range);
        issues.push(issue({
          source: params.source,
          symbol: params.symbol,
          timeframe: params.timeframe,
          code: "missing_bar_range",
          message: `Gap of ${round(gapMinutes, 2)} minutes between bars.`,
          range,
        }));
      }
    }
  }

  const latest = sorted[sorted.length - 1]!;
  const referenceEnd = params.endIso < params.asOfIso ? params.endIso : params.asOfIso;
  const ageMinutes = minutesBetween(latest.availableAt, referenceEnd);
  if (ageMinutes == null || ageMinutes > params.maxBarStalenessMinutes) {
    issues.push(issue({
      source: params.source,
      symbol: params.symbol,
      timeframe: params.timeframe,
      code: "stale_latest_bar",
      message: `Latest available bar ${latest.timestamp} is stale by quality threshold.`,
    }));
  }

  return { issues, missingRanges, latestBar: latest.timestamp };
}

function latestIso<T>(rows: T[], getIso: (row: T) => string | null | undefined): string | null {
  let latest: string | null = null;
  for (const row of rows) {
    const value = getIso(row);
    if (value && (!latest || value > latest)) latest = value;
  }
  return latest;
}

function sourceStatus(source: string, issues: DataQualityIssue[]): DataQualitySourceStatus {
  return {
    source,
    status: worstStatus(issues.map((item) => item.severity)),
    issues,
  };
}

async function buildReportOnly(
  storage: DataQualityStorage,
  userId: number,
  input: DataQualityRunInput,
): Promise<DataQualityReport> {
  const config = normalizeInput(input);
  const allIssues: DataQualityIssue[] = [];
  const perSymbol: DataQualitySymbolStatus[] = [];
  const missingDateRanges: DataQualityReport["missingDateRanges"] = [];
  const latestBars: Record<string, string | null> = {};

  for (const symbol of config.symbols) {
    const bars = await storage.getResearchMarketBars(userId, {
      symbol,
      timeframe: config.timeframe,
      source: config.source === "any" ? undefined : config.source,
      startIso: config.startIso,
      endIso: config.endIso,
    });
    const analysis = analyzeResearchBars({
      bars,
      symbol,
      timeframe: config.timeframe,
      source: config.source,
      startIso: config.startIso,
      endIso: config.endIso,
      asOfIso: config.asOfIso,
      maxBarStalenessMinutes: config.maxBarStalenessMinutes,
      maxPriceJumpPct: config.maxPriceJumpPct,
    });
    latestBars[symbol] = analysis.latestBar;
    allIssues.push(...analysis.issues);
    missingDateRanges.push(...analysis.missingRanges.map((range) => ({ symbol, ...range })));
    perSymbol.push({
      symbol,
      status: worstStatus(analysis.issues.map((item) => item.severity)),
      issues: analysis.issues,
      missingRanges: analysis.missingRanges,
    });
  }

  const macroEvents = await storage.getResearchEvents(userId, {
    category: "macro_regime",
    subjectKey: "US_MACRO",
    startIso: config.startIso,
    endIso: config.endIso,
  });
  if (macroEvents.length === 0) {
    allIssues.push(issue({
      severity: "warn",
      source: "macro_regime",
      code: "missing_macro_snapshots",
      message: "No macro regime snapshots are available for the research window.",
    }));
  } else {
    const latestMacro = latestIso(macroEvents, (event) => event.availableAt);
    const ageDays = latestMacro == null ? null : (minutesBetween(latestMacro, config.asOfIso) ?? 0) / (24 * 60);
    if (ageDays == null || ageDays > config.maxMacroStalenessDays) {
      allIssues.push(issue({
        severity: "warn",
        source: "macro_regime",
        code: "stale_macro_snapshots",
        message: `Latest macro snapshot is older than ${config.maxMacroStalenessDays} days.`,
      }));
    }
  }

  const calendarEvents = [
    ...await storage.getResearchEvents(userId, {
      category: "earnings",
      startIso: config.startIso,
      endIso: config.endIso,
    }),
    ...await storage.getResearchEvents(userId, {
      category: "economic_event",
      startIso: config.startIso,
      endIso: config.endIso,
    }),
  ];
  if (calendarEvents.length === 0) {
    allIssues.push(issue({
      severity: "warn",
      source: "event_calendar",
      code: "missing_event_calendar_coverage",
      message: "No earnings or economic calendar events are available for the research window.",
    }));
  }

  const costProfile = await storage.getLatestExecutionCostProfile(userId, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
  });
  if (!costProfile) {
    allIssues.push(issue({
      severity: "warn",
      source: "execution_costs",
      code: "missing_execution_cost_profile",
      message: "No paper execution cost profile is available.",
    }));
  } else {
    const ageDays = (minutesBetween(costProfile.generatedAt, config.asOfIso) ?? 0) / (24 * 60);
    if (ageDays > config.maxExecutionCostProfileAgeDays) {
      allIssues.push(issue({
        severity: "warn",
        source: "execution_costs",
        code: "stale_execution_cost_profile",
        message: `Latest execution cost profile is older than ${config.maxExecutionCostProfileAgeDays} days.`,
      }));
    }
  }

  const telemetry = await storage.listPaperOrderTelemetry(userId, { limit: 1000 });
  if (telemetry.length === 0) {
    allIssues.push(issue({
      severity: "warn",
      source: "order_telemetry",
      code: "missing_order_telemetry",
      message: "No paper order telemetry rows are available.",
    }));
  } else {
    const latestTelemetry = latestIso(telemetry, (row) => row.updatedAt);
    const ageDays = latestTelemetry == null ? null : (minutesBetween(latestTelemetry, config.asOfIso) ?? 0) / (24 * 60);
    if (ageDays == null || ageDays > config.maxOrderTelemetryAgeDays) {
      allIssues.push(issue({
        severity: "warn",
        source: "order_telemetry",
        code: "stale_order_telemetry",
        message: `Latest paper order telemetry is older than ${config.maxOrderTelemetryAgeDays} days.`,
      }));
    }
  }

  const status = worstStatus(allIssues.map((item) => item.severity));
  const staleSources = Array.from(new Set(allIssues.filter((item) => item.code.includes("stale")).map((item) => item.source)));
  const expectedSources = [
    config.source,
    "macro_regime",
    "event_calendar",
    "execution_costs",
    "order_telemetry",
  ];
  const perSource = Array.from(new Set([...expectedSources, ...allIssues.map((item) => item.source)])).map((source) =>
    sourceStatus(source, allIssues.filter((item) => item.source === source)),
  );

  return {
    generatedAt: config.asOfIso,
    status,
    config,
    perSource,
    perSymbol,
    missingDateRanges,
    staleSources,
    blockingReasons: allIssues.filter((item) => item.severity === "fail").map((item) => item.message),
    warningReasons: allIssues.filter((item) => item.severity === "warn").map((item) => item.message),
    issues: allIssues,
    payload: {
      checkedSymbols: config.symbols,
      checkedTimeframe: config.timeframe,
      checkedSource: config.source,
      latestBars,
      macroEvents: macroEvents.length,
      eventCalendarEvents: calendarEvents.length,
      executionCostProfileId: costProfile?.id ?? null,
      orderTelemetryRows: telemetry.length,
    },
  };
}

export async function buildDataQualityReport(
  storage: DataQualityStorage,
  userId: number,
  input: DataQualityRunInput = {},
): Promise<DataQualityReport> {
  return buildReportOnly(storage, userId, input);
}

export async function runDataQualityReport(
  storage: DataQualityStorage,
  userId: number,
  input: DataQualityRunInput = {},
): Promise<DataQualityResult> {
  const report = await buildDataQualityReport(storage, userId, input);
  const row = await storage.savePortfolioOptimizationHistory(userId, {
    timestamp: report.generatedAt,
    method: DATA_QUALITY_METHOD,
    regime: "research_data_quality",
    portfolioValue: 0,
    cash: 0,
    allocationJson: JSON.stringify({
      symbols: report.config.symbols,
      timeframe: report.config.timeframe,
      source: report.config.source,
      status: report.status,
    }),
    riskMetricsJson: JSON.stringify(report),
    expectedReturn: 0,
    expectedRisk: report.status === "fail" ? 1 : report.status === "warn" ? 0.5 : 0,
    sharpeRatio: 0,
    rationale: report.status === "pass"
      ? "Research data quality passed."
      : `Research data quality ${report.status}: ${report.blockingReasons.concat(report.warningReasons).slice(0, 5).join("; ")}`,
  });
  return { row, report };
}

export async function getLatestDataQualityReport(
  storage: Pick<IStorage, "getPortfolioOptimizationHistory">,
  userId: number,
): Promise<(PortfolioOptimizationHistoryRow & { report: DataQualityReport | null; summary: unknown }) | null> {
  const rows = await storage.getPortfolioOptimizationHistory(userId, { method: DATA_QUALITY_METHOD, limit: 1 });
  const latest = rows[0];
  if (!latest) return null;
  return {
    ...latest,
    report: parseJson<DataQualityReport | null>(latest.riskMetricsJson, null),
    summary: parseJson<unknown>(latest.allocationJson, null),
  };
}
