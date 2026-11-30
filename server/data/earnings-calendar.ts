import type { InsertResearchEvent } from "@shared/schema";
import { buildResearchEvent, type ResearchEventProvider } from "../research/data-layer";

export type EarningsGuidance = "raised" | "maintained" | "lowered" | "unknown";

export interface EarningsCalendarRecord {
  symbol: string;
  fiscalDateEnding: string | null;
  reportedDate: string;
  reportTime: "before_open" | "after_close" | "unknown";
  epsActual: number | null;
  epsEstimate: number | null;
  revenueActual: number | null;
  revenueEstimate: number | null;
  guidance: EarningsGuidance;
  provider: ResearchEventProvider;
  sourceId: string;
  qualityFlags: string[];
}

export interface GuidanceInputs {
  nextQuarterGuidanceEps?: number | null;
  currentConsensus?: number | null;
}

export interface EarningsCalendarFetchOptions {
  apiKey?: string;
  provider?: "alpha_vantage";
  fetchImpl?: typeof fetch;
}

interface AlphaVantageQuarterlyEarnings {
  fiscalDateEnding?: string;
  reportedDate?: string;
  reportedEPS?: string;
  estimatedEPS?: string;
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function earningsEventTime(reportedDate: string): string {
  return `${reportedDate}T13:30:00.000Z`;
}

export function classifyEarningsGuidance(inputs: GuidanceInputs): EarningsGuidance {
  const guidance = inputs.nextQuarterGuidanceEps;
  const consensus = inputs.currentConsensus;
  if (guidance == null || consensus == null || !Number.isFinite(guidance) || !Number.isFinite(consensus)) {
    return "unknown";
  }
  if (guidance > consensus) return "raised";
  if (guidance < consensus * 0.95) return "lowered";
  return "maintained";
}

export function normalizeAlphaVantageEarnings(
  symbol: string,
  rows: AlphaVantageQuarterlyEarnings[],
): EarningsCalendarRecord[] {
  const normalizedSymbol = symbol.trim().toUpperCase();
  return rows
    .filter((row) => typeof row.reportedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.reportedDate))
    .map((row) => ({
      symbol: normalizedSymbol,
      fiscalDateEnding: row.fiscalDateEnding ?? null,
      reportedDate: row.reportedDate!,
      reportTime: "unknown",
      epsActual: numberOrNull(row.reportedEPS),
      epsEstimate: numberOrNull(row.estimatedEPS),
      revenueActual: null,
      revenueEstimate: null,
      guidance: "unknown",
      provider: "alpha_vantage",
      sourceId: `alpha_vantage:${normalizedSymbol}:${row.reportedDate}`,
      qualityFlags: [
        "alpha_vantage_earnings_endpoint",
        "revenue_unavailable",
        "guidance_unavailable",
        "report_time_unknown",
      ],
    }));
}

export async function fetchAlphaVantageEarningsCalendar(
  symbol: string,
  options: EarningsCalendarFetchOptions = {},
): Promise<EarningsCalendarRecord[]> {
  const apiKey = options.apiKey ?? process.env.ALPHA_VANTAGE_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("ALPHA_VANTAGE_API_KEY is required for earnings calendar fetch.");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const normalizedSymbol = symbol.trim().toUpperCase();
  const url = new URL("https://www.alphavantage.co/query");
  url.searchParams.set("function", "EARNINGS");
  url.searchParams.set("symbol", normalizedSymbol);
  url.searchParams.set("apikey", apiKey);
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Alpha Vantage earnings request failed: ${response.status}`);
  }
  const payload = await response.json() as { quarterlyEarnings?: AlphaVantageQuarterlyEarnings[]; Note?: string; Information?: string };
  if (payload.Note || payload.Information) {
    throw new Error(payload.Note ?? payload.Information);
  }
  return normalizeAlphaVantageEarnings(normalizedSymbol, payload.quarterlyEarnings ?? []);
}

export function mapEarningsRecordsToResearchEvents(
  userId: number,
  records: EarningsCalendarRecord[],
  fetchedAt = new Date().toISOString(),
): InsertResearchEvent[] {
  return records.map((record) => {
    const eventTime = earningsEventTime(record.reportedDate);
    return buildResearchEvent({
      userId,
      category: "earnings",
      provider: record.provider,
      subjectKey: record.symbol,
      sourceId: record.sourceId,
      eventTime,
      availableAt: eventTime,
      fetchedAt,
      qualityFlags: record.qualityFlags,
      payload: {
        eventType: "earnings",
        event_type: "earnings",
        symbol: record.symbol,
        event_date: record.reportedDate,
        fiscalDateEnding: record.fiscalDateEnding,
        reportedDate: record.reportedDate,
        reportTime: record.reportTime,
        epsActual: record.epsActual,
        epsEstimate: record.epsEstimate,
        epsBeat: record.epsActual != null && record.epsEstimate != null ? record.epsActual > record.epsEstimate : null,
        revenueActual: record.revenueActual,
        revenueEstimate: record.revenueEstimate,
        revenueBeat: record.revenueActual != null && record.revenueEstimate != null
          ? record.revenueActual > record.revenueEstimate
          : null,
        guidance: record.guidance,
        gapPct: null,
        peadEligible: record.guidance === "raised" || record.guidance === "maintained",
        data: {
          eps_actual: record.epsActual,
          eps_estimate: record.epsEstimate,
          eps_beat: record.epsActual != null && record.epsEstimate != null ? record.epsActual > record.epsEstimate : null,
          revenue_actual: record.revenueActual,
          revenue_estimate: record.revenueEstimate,
          revenue_beat: record.revenueActual != null && record.revenueEstimate != null
            ? record.revenueActual > record.revenueEstimate
            : null,
          guidance: record.guidance,
          gap_pct: null,
          pead_eligible: record.guidance === "raised" || record.guidance === "maintained",
        },
      },
    });
  });
}
