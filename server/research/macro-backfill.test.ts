import { afterEach, describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  backfillFredMacroSnapshots,
  buildMacroSnapshots,
  FRED_MACRO_SERIES,
  getLatestMacroSnapshotAsOf,
  normalizeFredObservations,
  type FredMacroClient,
  type FredMacroSeriesId,
  type FredObservation,
} from "./macro-backfill";

const USER_ID = 1;

const baseSeriesValues: Record<FredMacroSeriesId, FredObservation[]> = {
  DFF: [
    { date: "2026-01-01", value: "4.50" },
    { date: "2026-01-02", value: "4.50" },
  ],
  FEDFUNDS: [{ date: "2026-01-01", value: "4.45" }],
  DGS10: [
    { date: "2026-01-01", value: "4.00" },
    { date: "2026-01-02", value: "4.10" },
  ],
  DGS2: [
    { date: "2026-01-01", value: "3.50" },
    { date: "2026-01-02", value: "3.60" },
  ],
  T10Y2Y: [
    { date: "2026-01-01", value: "0.50" },
    { date: "2026-01-02", value: "0.50" },
  ],
  CPIAUCSL: [
    { date: "2025-10-01", value: "300.0" },
    { date: "2025-11-01", value: "301.0" },
    { date: "2025-12-01", value: "302.0" },
    { date: "2026-01-01", value: "303.0" },
  ],
  UNRATE: [
    { date: "2025-10-01", value: "4.1" },
    { date: "2025-11-01", value: "4.1" },
    { date: "2025-12-01", value: "4.2" },
  ],
  VIXCLS: [
    { date: "2026-01-01", value: "14.0" },
    { date: "2026-01-02", value: "18.0" },
  ],
  WALCL: [
    { date: "2025-12-10", value: "7000000" },
    { date: "2025-12-17", value: "7010000" },
    { date: "2025-12-24", value: "7020000" },
    { date: "2025-12-31", value: "7030000" },
    { date: "2026-01-07", value: "7040000" },
  ],
};

function client(values: Partial<Record<FredMacroSeriesId, FredObservation[]>> = baseSeriesValues): FredMacroClient {
  return {
    fetchSeries: vi.fn(async (seriesId) => values[seriesId] ?? []),
  };
}

describe("FRED macro backfill", () => {
  afterEach(() => {
    delete process.env.RESEARCH_FRED_ENABLED;
    delete process.env.FRED_API_KEY;
  });

  it("fails cleanly when FRED is disabled or the API key is missing", async () => {
    const storage = new MemStorage();
    await expect(
      backfillFredMacroSnapshots(storage, {
        userId: USER_ID,
        start: "2026-01-01",
        end: "2026-01-31",
        source: "fred",
      }, client()),
    ).rejects.toThrow("disabled");

    process.env.RESEARCH_FRED_ENABLED = "true";
    await expect(
      backfillFredMacroSnapshots(storage, {
        userId: USER_ID,
        start: "2026-01-01",
        end: "2026-01-31",
        source: "fred",
      }),
    ).rejects.toThrow("FRED_API_KEY");
  });

  it("normalizes series values and skips missing observations", () => {
    expect(
      normalizeFredObservations("DGS10", [
        { date: "2026-01-01", value: "." },
        { date: "2026-01-02", value: "4.12" },
      ]),
    ).toEqual([
      {
        seriesId: "DGS10",
        date: "2026-01-02",
        value: 4.12,
        availableAt: "2026-01-03T00:00:00.000Z",
      },
    ]);
  });

  it("builds derived macro regimes from available observations", () => {
    const series = new Map<FredMacroSeriesId, ReturnType<typeof normalizeFredObservations>>();
    for (const seriesId of FRED_MACRO_SERIES) {
      series.set(seriesId, normalizeFredObservations(seriesId, baseSeriesValues[seriesId]));
    }

    const rows = buildMacroSnapshots(series, {
      userId: USER_ID,
      startIso: "2026-01-01T00:00:00.000Z",
      endIso: "2026-01-31T23:59:59.999Z",
      fetchedAt: "2026-02-01T00:00:00.000Z",
    });
    const payloads = rows.map((row) => JSON.parse(row.payloadJson));
    const jan3 = payloads.find((payload) => payload.asOfDate === "2026-01-03");

    expect(jan3.derived).toMatchObject({
      yieldCurveSlope: 0.5,
      volatilityRegime: "normal",
    });
    expect(["risk_on", "neutral", "risk_off"]).toContain(jan3.derived.overallMacroRegime);
  });

  it("upserts/deduplicates macro snapshots", async () => {
    process.env.RESEARCH_FRED_ENABLED = "true";
    const storage = new MemStorage();

    const first = await backfillFredMacroSnapshots(storage, {
      userId: USER_ID,
      start: "2026-01-01",
      end: "2026-01-31",
    }, client());
    const second = await backfillFredMacroSnapshots(storage, {
      userId: USER_ID,
      start: "2026-01-01",
      end: "2026-01-31",
    }, client());

    const events = await storage.getResearchEvents(USER_ID, {
      category: "macro_regime",
      provider: "fred",
      subjectKey: "US_MACRO",
      startIso: "2026-01-01T00:00:00.000Z",
      endIso: "2026-01-31T23:59:59.999Z",
    });

    expect(first.upserted).toBeGreaterThan(0);
    expect(second.upserted).toBe(first.upserted);
    expect(events).toHaveLength(first.snapshotsBuilt);
  });

  it("looks up only macro snapshots available at or before the trade timestamp", async () => {
    process.env.RESEARCH_FRED_ENABLED = "true";
    const storage = new MemStorage();
    await backfillFredMacroSnapshots(storage, {
      userId: USER_ID,
      start: "2026-01-01",
      end: "2026-01-31",
    }, client());

    const beforeDailyRatesAvailable = await getLatestMacroSnapshotAsOf(
      storage,
      USER_ID,
      "2026-01-01T15:00:00.000Z",
    );
    const afterDailyRatesAvailable = await getLatestMacroSnapshotAsOf(
      storage,
      USER_ID,
      "2026-01-03T12:00:00.000Z",
    );
    const beforeJanuaryCpiRelease = await getLatestMacroSnapshotAsOf(
      storage,
      USER_ID,
      "2026-01-20T12:00:00.000Z",
    );
    const afterJanuaryCpiRelease = await getLatestMacroSnapshotAsOf(
      storage,
      USER_ID,
      "2026-01-23T12:00:00.000Z",
    );

    expect(beforeDailyRatesAvailable).toBeNull();
    expect(afterDailyRatesAvailable?.snapshot.observations.DGS10?.date).toBe("2026-01-02");
    expect(beforeJanuaryCpiRelease?.snapshot.observations.CPIAUCSL?.date).not.toBe("2026-01-01");
    expect(afterJanuaryCpiRelease?.snapshot.observations.CPIAUCSL?.date).toBe("2026-01-01");
  });
});
