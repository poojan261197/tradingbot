import type { ResearchEventRow } from "@shared/schema";
import type { IStorage } from "../storage-types";

export type EventRiskLevel = "none" | "low" | "medium" | "high";
export type EarningsPhase = "pre_earnings" | "post_earnings" | "none";
export type EventContextLabel = "earnings_window" | "non_earnings_window" | "pre_earnings" | "post_earnings" | "none" | "macro_event_day" | "normal_day" | "risk_low" | "risk_medium" | "risk_high" | "risk_none";

export interface EventWindowFlags {
  isEarningsWindow: boolean;
  daysToEarnings: number | null;
  daysSinceEarnings: number | null;
  earningsPhase: EarningsPhase;
  isMajorMacroEventDay: boolean;
  eventRiskLevel: EventRiskLevel;
  eventTypes: string[];
  eventCount: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parsePayload(row: ResearchEventRow): Record<string, unknown> {
  try {
    return JSON.parse(row.payloadJson) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function startOfUtcDayMs(iso: string): number {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return Number.NaN;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function dayDiff(eventIso: string, asOfIso: string): number {
  return Math.round((startOfUtcDayMs(eventIso) - startOfUtcDayMs(asOfIso)) / MS_PER_DAY);
}

function maxRisk(left: EventRiskLevel, right: EventRiskLevel): EventRiskLevel {
  const order: Record<EventRiskLevel, number> = { none: 0, low: 1, medium: 2, high: 3 };
  return order[right] > order[left] ? right : left;
}

function normalizeRisk(value: unknown): EventRiskLevel {
  if (value === "high" || value === "medium" || value === "low") return value;
  return "none";
}

function eventType(row: ResearchEventRow): string {
  const payload = parsePayload(row);
  return String(payload.eventType ?? payload.type ?? row.category);
}

export async function getEventsAsOf(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  params: {
    symbol?: string | null;
    startIso: string;
    endIso: string;
    asOfIso: string;
    categories?: string[];
  },
): Promise<ResearchEventRow[]> {
  const subjectKeys = Array.from(new Set(["US_MACRO", "US_MARKET", params.symbol?.trim().toUpperCase()].filter(Boolean) as string[]));
  const categories = params.categories?.length ? params.categories : ["earnings", "economic_event", "market_calendar", "corporate_action"];
  const rows: ResearchEventRow[] = [];
  for (const category of categories) {
    for (const subjectKey of subjectKeys) {
      rows.push(...await storage.getResearchEvents(userId, {
        category,
        subjectKey,
        startIso: params.startIso,
        endIso: params.endIso,
        asOfIso: params.asOfIso,
      }));
    }
  }
  const seen = new Set<string>();
  return rows
    .filter((row) => row.availableAt <= params.asOfIso)
    .filter((row) => {
      const key = `${row.id}:${row.category}:${row.subjectKey}:${row.eventTime}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.eventTime.localeCompare(b.eventTime) || a.id - b.id);
}

export async function getNearestEarningsEventAsOf(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  symbol: string,
  asOfIso: string,
  windowDays = 7,
): Promise<{ event: ResearchEventRow; daysFromTrade: number } | null> {
  const start = new Date(asOfIso);
  const end = new Date(asOfIso);
  start.setUTCDate(start.getUTCDate() - windowDays);
  end.setUTCDate(end.getUTCDate() + windowDays);
  const events = await getEventsAsOf(storage, userId, {
    symbol,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    asOfIso,
    categories: ["earnings"],
  });
  let nearest: { event: ResearchEventRow; daysFromTrade: number } | null = null;
  for (const event of events.filter((row) => row.subjectKey === symbol.toUpperCase())) {
    const days = dayDiff(event.eventTime, asOfIso);
    if (!nearest || Math.abs(days) < Math.abs(nearest.daysFromTrade)) {
      nearest = { event, daysFromTrade: days };
    }
  }
  return nearest;
}

export async function getEventWindowFlagsAsOf(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  params: {
    symbol: string;
    asOfIso: string;
    earningsWindowDays?: number;
  },
): Promise<EventWindowFlags> {
  const windowDays = Math.max(0, params.earningsWindowDays ?? 3);
  const start = new Date(params.asOfIso);
  const end = new Date(params.asOfIso);
  start.setUTCDate(start.getUTCDate() - Math.max(windowDays, 1));
  end.setUTCDate(end.getUTCDate() + Math.max(windowDays, 1));
  const events = await getEventsAsOf(storage, userId, {
    symbol: params.symbol,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    asOfIso: params.asOfIso,
  });

  let daysToEarnings: number | null = null;
  let daysSinceEarnings: number | null = null;
  let risk: EventRiskLevel = "none";
  const eventTypes: string[] = [];
  let isMajorMacroEventDay = false;

  for (const event of events) {
    const type = eventType(event);
    eventTypes.push(type);
    const payload = parsePayload(event);
    risk = maxRisk(risk, normalizeRisk(payload.riskLevel));
    const days = dayDiff(event.eventTime, params.asOfIso);
    if (event.category === "earnings" && event.subjectKey === params.symbol.toUpperCase()) {
      if (days >= 0 && Math.abs(days) <= windowDays && (daysToEarnings == null || days < daysToEarnings)) daysToEarnings = days;
      if (days <= 0 && Math.abs(days) <= windowDays && (daysSinceEarnings == null || Math.abs(days) < daysSinceEarnings)) daysSinceEarnings = Math.abs(days);
    }
    if (event.category === "economic_event" && Math.abs(days) === 0 && normalizeRisk(payload.riskLevel) === "high") {
      isMajorMacroEventDay = true;
      risk = maxRisk(risk, "high");
    }
  }

  const isEarningsWindow = daysToEarnings != null || daysSinceEarnings != null;
  const earningsPhase: EarningsPhase = daysToEarnings != null && daysToEarnings > 0
    ? "pre_earnings"
    : daysSinceEarnings != null && daysSinceEarnings >= 0
      ? "post_earnings"
      : "none";

  return {
    isEarningsWindow,
    daysToEarnings,
    daysSinceEarnings,
    earningsPhase,
    isMajorMacroEventDay,
    eventRiskLevel: risk,
    eventTypes: Array.from(new Set(eventTypes)),
    eventCount: events.length,
  };
}

export function eventContextLabels(flags: EventWindowFlags): EventContextLabel[] {
  const labels: EventContextLabel[] = [
    flags.isEarningsWindow ? "earnings_window" : "non_earnings_window",
    flags.isMajorMacroEventDay ? "macro_event_day" : "normal_day",
    `risk_${flags.eventRiskLevel}` as EventContextLabel,
  ];
  if (flags.earningsPhase === "pre_earnings") labels.push("pre_earnings");
  if (flags.earningsPhase === "post_earnings") labels.push("post_earnings");
  if (flags.earningsPhase === "none") labels.push("none");
  return labels;
}
