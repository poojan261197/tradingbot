import type { InsertResearchEvent } from "@shared/schema";
import type { IStorage } from "../storage-types";
import { buildResearchEvent, getResearchProviderConfig } from "./data-layer";

export interface BackfillEventsInput {
  userId: number;
  start: string;
  end: string;
  symbols?: string[];
  sources?: Array<"finnhub" | "fmp" | "manual">;
}

export interface BackfillEventsReport {
  startIso: string;
  endIso: string;
  symbols: string[];
  attemptedProviders: string[];
  rowsBuilt: number;
  upserted: number;
  errors: Array<{ provider: string; message: string }>;
  generatedAt: string;
}

export interface EarningsCalendarEvent {
  symbol: string;
  date: string;
  hour?: "bmo" | "amc" | "dmh" | string | null;
  epsActual?: number | null;
  epsEstimate?: number | null;
  revenueActual?: number | null;
  revenueEstimate?: number | null;
  sourceId?: string | null;
}

export interface EarningsProviderClient {
  name: "finnhub" | "fmp";
  enabled: boolean;
  fetchEarnings(input: { start: string; end: string; symbols: string[] }): Promise<EarningsCalendarEvent[]>;
}

export class EventBackfillError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "EventBackfillError";
  }
}

function envFlag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function requireKey(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new EventBackfillError(`${name} is required for this event provider.`, 400);
  return value;
}

function envEnabled(name: string): boolean {
  return envFlag(process.env[name], false);
}

function dateIso(value: string, boundary: "start" | "end"): string {
  const trimmed = value.trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}${boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z"}`
    : trimmed;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new EventBackfillError(`Invalid ${boundary} date: ${value}`);
  return date.toISOString();
}

function normalizeSymbols(symbols: string[] | undefined): string[] {
  return Array.from(new Set((symbols ?? [])
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean)));
}

function ymd(iso: string): string {
  return iso.slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function firstFriday(year: number, monthIndex: number): string {
  let date = new Date(Date.UTC(year, monthIndex, 1, 13, 30, 0, 0));
  while (date.getUTCDay() !== 5) date = addDays(date, 1);
  return date.toISOString();
}

function monthlyApproxDay(year: number, monthIndex: number, day: number): string {
  return new Date(Date.UTC(year, monthIndex, day, 13, 30, 0, 0)).toISOString();
}

const FOMC_DATES = [
  "2022-01-26", "2022-03-16", "2022-05-04", "2022-06-15", "2022-07-27", "2022-09-21", "2022-11-02", "2022-12-14",
  "2023-02-01", "2023-03-22", "2023-05-03", "2023-06-14", "2023-07-26", "2023-09-20", "2023-11-01", "2023-12-13",
  "2024-01-31", "2024-03-20", "2024-05-01", "2024-06-12", "2024-07-31", "2024-09-18", "2024-11-07", "2024-12-18",
  "2025-01-29", "2025-03-19", "2025-05-07", "2025-06-18", "2025-07-30", "2025-09-17", "2025-10-29", "2025-12-10",
  "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17", "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
];

function earningsEventTime(event: EarningsCalendarEvent): string {
  const hour = event.hour?.toLowerCase();
  if (hour === "bmo") return `${event.date}T12:00:00.000Z`;
  if (hour === "amc") return `${event.date}T21:00:00.000Z`;
  return `${event.date}T13:30:00.000Z`;
}

function earningsAvailableAt(event: EarningsCalendarEvent): string {
  if (event.epsActual != null || event.revenueActual != null) return earningsEventTime(event);
  return new Date(`${event.date}T00:00:00.000Z`).toISOString();
}

export function mapEarningsEvents(params: {
  userId: number;
  provider: "finnhub" | "fmp";
  events: EarningsCalendarEvent[];
  fetchedAt: string;
}): InsertResearchEvent[] {
  return params.events.map((event) => {
    const eventTime = earningsEventTime(event);
    const surprise = event.epsActual != null && event.epsEstimate != null
      ? event.epsActual - event.epsEstimate
      : null;
    return buildResearchEvent({
      userId: params.userId,
      category: "earnings",
      provider: params.provider,
      subjectKey: event.symbol.toUpperCase(),
      eventTime,
      availableAt: earningsAvailableAt(event),
      fetchedAt: params.fetchedAt,
      sourceId: event.sourceId ?? `${event.symbol}-${event.date}`,
      payload: {
        eventType: "earnings",
        symbol: event.symbol.toUpperCase(),
        date: event.date,
        hour: event.hour ?? null,
        epsActual: event.epsActual ?? null,
        epsEstimate: event.epsEstimate ?? null,
        epsSurprise: surprise,
        revenueActual: event.revenueActual ?? null,
        revenueEstimate: event.revenueEstimate ?? null,
        riskLevel: "high",
      },
    });
  });
}

export function buildManualMacroEvents(params: { userId: number; startIso: string; endIso: string; fetchedAt: string }): InsertResearchEvent[] {
  const startYear = new Date(params.startIso).getUTCFullYear();
  const endYear = new Date(params.endIso).getUTCFullYear();
  const rows: InsertResearchEvent[] = [];
  for (let year = startYear; year <= endYear; year += 1) {
    for (let month = 0; month < 12; month += 1) {
      rows.push(buildResearchEvent({
        userId: params.userId,
        category: "economic_event",
        provider: "manual",
        subjectKey: "US_MACRO",
        eventTime: monthlyApproxDay(year, month, 12),
        availableAt: monthlyApproxDay(year, month, 12),
        fetchedAt: params.fetchedAt,
        sourceId: `manual-cpi-${year}-${month + 1}`,
        payload: { eventType: "CPI", riskLevel: "high", scheduleQuality: "approximate_monthly" },
        qualityFlags: ["approximate_date"],
      }));
      rows.push(buildResearchEvent({
        userId: params.userId,
        category: "economic_event",
        provider: "manual",
        subjectKey: "US_MACRO",
        eventTime: firstFriday(year, month),
        availableAt: firstFriday(year, month),
        fetchedAt: params.fetchedAt,
        sourceId: `manual-jobs-${year}-${month + 1}`,
        payload: { eventType: "JOBS", riskLevel: "high", scheduleQuality: "first_friday_approximation" },
        qualityFlags: ["approximate_date"],
      }));
    }
  }
  for (const date of FOMC_DATES) {
    const eventTime = `${date}T19:00:00.000Z`;
    rows.push(buildResearchEvent({
      userId: params.userId,
      category: "economic_event",
      provider: "manual",
      subjectKey: "US_MACRO",
      eventTime,
      availableAt: eventTime,
      fetchedAt: params.fetchedAt,
      sourceId: `manual-fomc-${date}`,
      payload: { eventType: "FOMC", riskLevel: "high", scheduleQuality: "known_calendar" },
    }));
  }
  return rows.filter((row) => row.eventTime >= params.startIso && row.eventTime <= params.endIso);
}

export function createFinnhubEarningsClient(): EarningsProviderClient {
  return {
    name: "finnhub",
    enabled: envFlag(process.env.RESEARCH_FINNHUB_ENABLED, false),
    async fetchEarnings({ start, end, symbols }) {
      const token = requireKey("FINNHUB_API_KEY");
      const rows: EarningsCalendarEvent[] = [];
      for (const symbol of symbols) {
        const url = new URL("https://finnhub.io/api/v1/calendar/earnings");
        url.searchParams.set("from", start);
        url.searchParams.set("to", end);
        url.searchParams.set("symbol", symbol);
        url.searchParams.set("token", token);
        const response = await fetch(url);
        if (!response.ok) throw new EventBackfillError(`Finnhub earnings request failed: ${response.status}`, 502);
        const json = await response.json() as { earningsCalendar?: any[] };
        for (const item of json.earningsCalendar ?? []) {
          rows.push({
            symbol: String(item.symbol ?? symbol).toUpperCase(),
            date: String(item.date),
            hour: item.hour ?? null,
            epsActual: item.epsActual ?? null,
            epsEstimate: item.epsEstimate ?? null,
            revenueActual: item.revenueActual ?? null,
            revenueEstimate: item.revenueEstimate ?? null,
            sourceId: item.id != null ? String(item.id) : null,
          });
        }
      }
      return rows;
    },
  };
}

export function createFmpEarningsClient(): EarningsProviderClient {
  return {
    name: "fmp",
    enabled: envFlag(process.env.RESEARCH_FMP_ENABLED, false),
    async fetchEarnings({ start, end, symbols }) {
      const apiKey = requireKey("FMP_API_KEY");
      const rows: EarningsCalendarEvent[] = [];
      for (const symbol of symbols) {
        const url = new URL(`https://financialmodelingprep.com/api/v3/historical/earning_calendar/${encodeURIComponent(symbol)}`);
        url.searchParams.set("from", start);
        url.searchParams.set("to", end);
        url.searchParams.set("apikey", apiKey);
        const response = await fetch(url);
        if (!response.ok) throw new EventBackfillError(`FMP earnings request failed: ${response.status}`, 502);
        const json = await response.json() as any[];
        for (const item of json ?? []) {
          rows.push({
            symbol: String(item.symbol ?? symbol).toUpperCase(),
            date: String(item.date),
            hour: item.time ?? null,
            epsActual: item.eps ?? item.epsActual ?? null,
            epsEstimate: item.epsEstimated ?? item.epsEstimate ?? null,
            revenueActual: item.revenue ?? null,
            revenueEstimate: item.revenueEstimated ?? null,
            sourceId: `${symbol}-${item.date}`,
          });
        }
      }
      return rows;
    },
  };
}

export async function backfillResearchEvents(
  storage: Pick<IStorage, "upsertResearchEvents">,
  input: BackfillEventsInput,
  providerClients: EarningsProviderClient[] = [createFinnhubEarningsClient(), createFmpEarningsClient()],
): Promise<BackfillEventsReport> {
  const startIso = dateIso(input.start, "start");
  const endIso = dateIso(input.end, "end");
  if (startIso > endIso) throw new EventBackfillError("start must be before end.");
  const symbols = normalizeSymbols(input.symbols);
  const sources = input.sources?.length ? input.sources : ["finnhub", "fmp", "manual"];
  const fetchedAt = new Date().toISOString();
  const report: BackfillEventsReport = {
    startIso,
    endIso,
    symbols,
    attemptedProviders: [],
    rowsBuilt: 0,
    upserted: 0,
    errors: [],
    generatedAt: fetchedAt,
  };
  const config = getResearchProviderConfig();
  const enabledByConfig: Record<string, boolean> = {
    finnhub: config.finnhubEnabled,
    fmp: config.fmpEnabled,
    manual: true,
  };
  const requiredKeyByProvider: Record<"finnhub" | "fmp", string> = {
    finnhub: "FINNHUB_API_KEY",
    fmp: "FMP_API_KEY",
  };

  const rows: InsertResearchEvent[] = [];
  if (sources.includes("manual")) {
    report.attemptedProviders.push("manual");
    rows.push(...buildManualMacroEvents({ userId: input.userId, startIso, endIso, fetchedAt }));
  }

  for (const client of providerClients) {
    if (!sources.includes(client.name)) continue;
    if (!client.enabled) continue;
    if (!enabledByConfig[client.name]) {
      report.attemptedProviders.push(client.name);
      const keyName = requiredKeyByProvider[client.name];
      const flagName = client.name === "finnhub" ? "RESEARCH_FINNHUB_ENABLED" : "RESEARCH_FMP_ENABLED";
      const message = envEnabled(flagName)
        ? `${keyName} is required for ${client.name} event ingestion.`
        : `${flagName} is disabled.`;
      report.errors.push({ provider: client.name, message });
      continue;
    }
    if (symbols.length === 0) continue;
    report.attemptedProviders.push(client.name);
    try {
      const events = await client.fetchEarnings({ start: ymd(startIso), end: ymd(endIso), symbols });
      rows.push(...mapEarningsEvents({ userId: input.userId, provider: client.name, events, fetchedAt }));
    } catch (error) {
      report.errors.push({ provider: client.name, message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (rows.length === 0 && report.attemptedProviders.length === 0) {
    throw new EventBackfillError("No event providers are enabled. Enable RESEARCH_FINNHUB_ENABLED, RESEARCH_FMP_ENABLED, or include manual events.", 400);
  }
  if (rows.length === 0 && report.errors.length > 0) {
    throw new EventBackfillError(
      `Event backfill failed: ${report.errors.map((error) => `${error.provider}: ${error.message}`).join("; ")}`,
      400,
    );
  }
  report.rowsBuilt = rows.length;
  report.upserted = await storage.upsertResearchEvents(input.userId, rows);
  return report;
}
