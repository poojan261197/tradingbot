import type { InsertResearchEvent, ResearchEventRow } from "@shared/schema";
import type { IStorage } from "../storage-types";
import { buildResearchEvent } from "./data-layer";

export const FRED_MACRO_SERIES = [
  "DFF",
  "FEDFUNDS",
  "DGS10",
  "DGS2",
  "T10Y2Y",
  "CPIAUCSL",
  "UNRATE",
  "VIXCLS",
  "WALCL",
] as const;

export type FredMacroSeriesId = (typeof FRED_MACRO_SERIES)[number];
export type MacroTrend = "rising" | "falling" | "flat" | "unknown";
export type VolatilityRegime = "low" | "normal" | "high" | "stressed" | "unknown";
export type OverallMacroRegime = "risk_on" | "neutral" | "risk_off";

export interface FredObservation {
  date: string;
  value: string;
}

export interface NormalizedFredObservation {
  seriesId: FredMacroSeriesId;
  date: string;
  value: number;
  availableAt: string;
}

export interface MacroSnapshotPayload {
  asOfDate: string;
  source: "fred";
  observations: Partial<Record<FredMacroSeriesId, {
    date: string;
    value: number;
    availableAt: string;
  }>>;
  derived: {
    fedFundsRate: number | null;
    tenYearYield: number | null;
    twoYearYield: number | null;
    yieldCurveSlope: number | null;
    cpi: number | null;
    unemploymentRate: number | null;
    vix: number | null;
    fedBalanceSheet: number | null;
    rateTrend: MacroTrend;
    inflationTrend: MacroTrend;
    unemploymentTrend: MacroTrend;
    volatilityRegime: VolatilityRegime;
    liquidityTrend: MacroTrend;
    overallMacroRegime: OverallMacroRegime;
  };
}

export interface BackfillMacroInput {
  userId: number;
  start: string;
  end: string;
  source?: "fred";
}

export interface BackfillMacroReport {
  source: "fred";
  startIso: string;
  endIso: string;
  requestedSeries: FredMacroSeriesId[];
  observationsFetched: number;
  snapshotsBuilt: number;
  upserted: number;
  generatedAt: string;
}

export interface FredMacroClient {
  fetchSeries(seriesId: FredMacroSeriesId, start: string, end: string): Promise<FredObservation[]>;
}

export class MacroBackfillError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "MacroBackfillError";
  }
}

function envFlag(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function dateOnlyIso(value: string, boundary: "start" | "end"): string {
  const trimmed = value.trim();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}${boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z"}`
    : trimmed;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new MacroBackfillError(`Invalid ${boundary} date: ${value}`);
  }
  return date.toISOString();
}

function ymdToIso(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toISOString();
}

function addDaysIso(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString();
}

function observationLagDays(seriesId: FredMacroSeriesId): number {
  if (seriesId === "CPIAUCSL" || seriesId === "UNRATE" || seriesId === "FEDFUNDS") return 21;
  if (seriesId === "WALCL") return 2;
  return 1;
}

function round(value: number | null, digits = 4): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function trend(current: number | null, previous: number | null, threshold: number): MacroTrend {
  if (current == null || previous == null) return "unknown";
  const delta = current - previous;
  if (Math.abs(delta) <= threshold) return "flat";
  return delta > 0 ? "rising" : "falling";
}

function volatilityRegime(vix: number | null): VolatilityRegime {
  if (vix == null) return "unknown";
  if (vix >= 35) return "stressed";
  if (vix >= 25) return "high";
  if (vix <= 15) return "low";
  return "normal";
}

function overallRegime(params: {
  slope: number | null;
  rateTrend: MacroTrend;
  inflationTrend: MacroTrend;
  unemploymentTrend: MacroTrend;
  volatilityRegime: VolatilityRegime;
  liquidityTrend: MacroTrend;
}): OverallMacroRegime {
  let riskOffScore = 0;
  let riskOnScore = 0;

  if (params.volatilityRegime === "stressed") riskOffScore += 3;
  if (params.volatilityRegime === "high") riskOffScore += 2;
  if (params.volatilityRegime === "low" || params.volatilityRegime === "normal") riskOnScore += 1;
  if (params.slope != null && params.slope < 0) riskOffScore += 2;
  if (params.slope != null && params.slope > 0.75) riskOnScore += 1;
  if (params.rateTrend === "rising") riskOffScore += 1;
  if (params.rateTrend === "falling") riskOnScore += 1;
  if (params.inflationTrend === "rising") riskOffScore += 1;
  if (params.unemploymentTrend === "rising") riskOffScore += 1;
  if (params.unemploymentTrend === "falling") riskOnScore += 1;
  if (params.liquidityTrend === "falling") riskOffScore += 1;
  if (params.liquidityTrend === "rising") riskOnScore += 1;

  if (riskOffScore >= 3 && riskOffScore > riskOnScore) return "risk_off";
  if (riskOnScore >= 3 && riskOffScore <= 1) return "risk_on";
  return "neutral";
}

export function normalizeFredObservations(
  seriesId: FredMacroSeriesId,
  observations: FredObservation[],
): NormalizedFredObservation[] {
  return observations
    .map((observation) => {
      const value = Number(observation.value);
      if (!Number.isFinite(value)) return null;
      return {
        seriesId,
        date: observation.date,
        value,
        availableAt: addDaysIso(observation.date, observationLagDays(seriesId)),
      };
    })
    .filter((row): row is NormalizedFredObservation => row != null)
    .sort((left, right) => left.date.localeCompare(right.date));
}

function latestAvailable(
  observations: NormalizedFredObservation[],
  asOfIso: string,
): NormalizedFredObservation | null {
  let latest: NormalizedFredObservation | null = null;
  for (const observation of observations) {
    if (observation.availableAt <= asOfIso) latest = observation;
  }
  return latest;
}

function previousAvailable(
  observations: NormalizedFredObservation[],
  latest: NormalizedFredObservation | null,
  offset: number,
): NormalizedFredObservation | null {
  if (!latest) return null;
  const available = observations.filter((observation) => observation.availableAt <= latest.availableAt);
  const index = available.findIndex((observation) => observation.date === latest.date);
  const previousIndex = index - offset;
  return previousIndex >= 0 ? available[previousIndex] ?? null : null;
}

export function buildMacroSnapshots(
  series: Map<FredMacroSeriesId, NormalizedFredObservation[]>,
  params: { userId: number; startIso: string; endIso: string; fetchedAt: string },
): InsertResearchEvent[] {
  const eventTimes = new Set<string>();
  for (const observations of Array.from(series.values())) {
    for (const observation of observations) {
      if (observation.availableAt >= params.startIso && observation.availableAt <= params.endIso) {
        eventTimes.add(observation.availableAt);
      }
    }
  }

  const rows: InsertResearchEvent[] = [];
  for (const asOfIso of Array.from(eventTimes).sort()) {
    const observations: MacroSnapshotPayload["observations"] = {};
    for (const seriesId of FRED_MACRO_SERIES) {
      const latest = latestAvailable(series.get(seriesId) ?? [], asOfIso);
      if (latest) {
        observations[seriesId] = {
          date: latest.date,
          value: latest.value,
          availableAt: latest.availableAt,
        };
      }
    }

    const dff = observations.DFF?.value ?? null;
    const fedFunds = dff ?? observations.FEDFUNDS?.value ?? null;
    const dgs10 = observations.DGS10?.value ?? null;
    const dgs2 = observations.DGS2?.value ?? null;
    const slope = observations.T10Y2Y?.value ?? (dgs10 != null && dgs2 != null ? dgs10 - dgs2 : null);
    const cpi = observations.CPIAUCSL?.value ?? null;
    const unemployment = observations.UNRATE?.value ?? null;
    const vix = observations.VIXCLS?.value ?? null;
    const liquidity = observations.WALCL?.value ?? null;

    const latestRate = latestAvailable(series.get("DFF") ?? [], asOfIso) ?? latestAvailable(series.get("FEDFUNDS") ?? [], asOfIso);
    const previousRate = previousAvailable(series.get(latestRate?.seriesId ?? "DFF") ?? [], latestRate, 20);
    const latestCpi = latestAvailable(series.get("CPIAUCSL") ?? [], asOfIso);
    const previousCpi = previousAvailable(series.get("CPIAUCSL") ?? [], latestCpi, 3);
    const latestUnrate = latestAvailable(series.get("UNRATE") ?? [], asOfIso);
    const previousUnrate = previousAvailable(series.get("UNRATE") ?? [], latestUnrate, 3);
    const latestLiquidity = latestAvailable(series.get("WALCL") ?? [], asOfIso);
    const previousLiquidity = previousAvailable(series.get("WALCL") ?? [], latestLiquidity, 4);

    const rateTrend = trend(fedFunds, previousRate?.value ?? null, 0.05);
    const inflationTrend = trend(cpi, previousCpi?.value ?? null, 0.2);
    const unemploymentTrend = trend(unemployment, previousUnrate?.value ?? null, 0.1);
    const liquidityTrend = trend(
      liquidity,
      previousLiquidity?.value ?? null,
      previousLiquidity ? Math.abs(previousLiquidity.value) * 0.005 : 0,
    );
    const volRegime = volatilityRegime(vix);
    const regime = overallRegime({
      slope,
      rateTrend,
      inflationTrend,
      unemploymentTrend,
      volatilityRegime: volRegime,
      liquidityTrend,
    });

    const payload: MacroSnapshotPayload = {
      asOfDate: asOfIso.slice(0, 10),
      source: "fred",
      observations,
      derived: {
        fedFundsRate: round(fedFunds),
        tenYearYield: round(dgs10),
        twoYearYield: round(dgs2),
        yieldCurveSlope: round(slope),
        cpi: round(cpi),
        unemploymentRate: round(unemployment),
        vix: round(vix),
        fedBalanceSheet: round(liquidity),
        rateTrend,
        inflationTrend,
        unemploymentTrend,
        volatilityRegime: volRegime,
        liquidityTrend,
        overallMacroRegime: regime,
      },
    };

    rows.push(buildResearchEvent({
      userId: params.userId,
      category: "macro_regime",
      provider: "fred",
      subjectKey: "US_MACRO",
      sourceId: `fred-macro-${payload.asOfDate}`,
      eventTime: asOfIso,
      availableAt: asOfIso,
      fetchedAt: params.fetchedAt,
      payload,
      qualityFlags: ["macro_context_only", "availability_lag_applied"],
    }));
  }
  return rows;
}

function defaultFredClient(): FredMacroClient {
  const apiKey = process.env.FRED_API_KEY?.trim();
  if (!apiKey) {
    throw new MacroBackfillError("FRED_API_KEY is required when RESEARCH_FRED_ENABLED=true.", 400);
  }
  return {
    async fetchSeries(seriesId, start, end) {
      const params = new URLSearchParams({
        series_id: seriesId,
        api_key: apiKey,
        file_type: "json",
        observation_start: start.slice(0, 10),
        observation_end: end.slice(0, 10),
      });
      const response = await fetch(`https://api.stlouisfed.org/fred/series/observations?${params.toString()}`);
      if (!response.ok) {
        throw new Error(`FRED ${seriesId} request failed with HTTP ${response.status}`);
      }
      const data = await response.json() as { observations?: FredObservation[]; error_message?: string };
      if (data.error_message) {
        throw new Error(`FRED ${seriesId} error: ${data.error_message}`);
      }
      return data.observations ?? [];
    },
  };
}

export async function backfillFredMacroSnapshots(
  storage: Pick<IStorage, "upsertResearchEvents">,
  input: BackfillMacroInput,
  client?: FredMacroClient,
): Promise<BackfillMacroReport> {
  if ((input.source ?? "fred") !== "fred") {
    throw new MacroBackfillError(`Unsupported macro source: ${input.source}`);
  }
  if (!envFlag(process.env.RESEARCH_FRED_ENABLED, false)) {
    throw new MacroBackfillError("FRED research data provider is disabled by RESEARCH_FRED_ENABLED.", 400);
  }
  if (!Number.isInteger(input.userId) || input.userId <= 0) {
    throw new MacroBackfillError("userId must be a positive integer.");
  }
  const startIso = dateOnlyIso(input.start, "start");
  const endIso = dateOnlyIso(input.end, "end");
  if (new Date(startIso).getTime() >= new Date(endIso).getTime()) {
    throw new MacroBackfillError("Start date must be before end date.");
  }

  const fred = client ?? defaultFredClient();
  const fetchedAt = new Date().toISOString();
  const series = new Map<FredMacroSeriesId, NormalizedFredObservation[]>();
  let observationsFetched = 0;

  for (const seriesId of FRED_MACRO_SERIES) {
    const raw = await fred.fetchSeries(seriesId, startIso, endIso);
    const normalized = normalizeFredObservations(seriesId, raw);
    observationsFetched += normalized.length;
    series.set(seriesId, normalized);
  }

  const rows = buildMacroSnapshots(series, {
    userId: input.userId,
    startIso,
    endIso,
    fetchedAt,
  });
  const upserted = await storage.upsertResearchEvents(input.userId, rows);

  return {
    source: "fred",
    startIso,
    endIso,
    requestedSeries: [...FRED_MACRO_SERIES],
    observationsFetched,
    snapshotsBuilt: rows.length,
    upserted,
    generatedAt: fetchedAt,
  };
}

export function parseMacroSnapshot(row: ResearchEventRow): MacroSnapshotPayload {
  return JSON.parse(row.payloadJson) as MacroSnapshotPayload;
}

export async function getLatestMacroSnapshotAsOf(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  asOfIso: string,
): Promise<{ event: ResearchEventRow; snapshot: MacroSnapshotPayload } | null> {
  const events = await storage.getResearchEvents(userId, {
    category: "macro_regime",
    provider: "fred",
    subjectKey: "US_MACRO",
    asOfIso,
  });
  const usable = events.filter((event) => event.eventTime <= asOfIso && event.availableAt <= asOfIso);
  const latest = usable[usable.length - 1] ?? null;
  return latest ? { event: latest, snapshot: parseMacroSnapshot(latest) } : null;
}
