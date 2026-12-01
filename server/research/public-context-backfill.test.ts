import { describe, expect, it, vi } from "vitest";
import {
  backfillPublicContext,
  mapAlfredObservations,
  mapCftcRows,
  mapGdeltArticles,
  gdeltTimestamp,
  mapSecSubmissions,
  parseBeaSchedule,
  parseBlsCalendar,
} from "./public-context-backfill";

const input = {
  userId: 1, start: "2026-01-01", end: "2026-12-31", startIso: "2026-01-01T00:00:00.000Z",
  endIso: "2026-12-31T23:59:59.999Z", symbols: ["AAPL"], fetchedAt: "2026-11-30T00:00:00.000Z",
};

describe("public context mappers", () => {
  it("maps SEC acceptance time without leaking a filing early", () => {
    const rows = mapSecSubmissions(input, "AAPL", { cik: "320193", filings: { recent: {
      form: ["10-Q"], filingDate: ["2026-08-01"], reportDate: ["2026-06-30"],
      acceptanceDateTime: ["2026-08-01T16:05:00-04:00"], accessionNumber: ["abc"], primaryDocument: ["q.htm"],
    } } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "sec", category: "corporate_filing", subjectKey: "AAPL", availableAt: "2026-08-01T20:05:00.000Z" });
  });

  it("maps the initial ALFRED vintage date as availability", () => {
    const [row] = mapAlfredObservations(input, "CPIAUCSL", [{ date: "2026-06-01", realtime_start: "2026-07-14", realtime_end: "2026-07-14", value: "301.5" }]);
    expect(row).toMatchObject({ provider: "alfred", category: "macro_vintage", availableAt: "2026-07-14T23:59:59.000Z" });
  });

  it("parses GDELT, BLS, BEA and CFTC source formats", () => {
    expect(gdeltTimestamp("2026-06-01T13:00:00.000Z")).toBe("20260601130000");
    expect(mapGdeltArticles(input, [{ seendate: "20260601T130000Z", title: "Markets", url: "https://example.test/a" }])).toHaveLength(1);
    const bls = parseBlsCalendar(input, "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:test\r\nDTSTART;TZID=US-Eastern:20260605T083000\r\nSUMMARY:Employment Situation\r\nEND:VEVENT\r\nEND:VCALENDAR");
    expect(bls[0]).toMatchObject({ provider: "bls", availableAt: "2026-06-05T12:30:00.000Z" });
    const bea = parseBeaSchedule(input, '<h2>2026</h2><table><tr><td><div class="release-date">January 22</div><small>8:30 AM</small></td><td class="release-title">Gross Domestic Product</td><td><a href="/news/test">View</a></td></tr></table>');
    expect(bea[0]).toMatchObject({ provider: "bea", category: "economic_release" });
    const cftc = mapCftcRows(input, [{ id: "1", commodity_name: "GOLD", report_date_as_yyyy_mm_dd: "2026-06-02T00:00:00.000", open_interest_all: "100" }]);
    expect(cftc[0]).toMatchObject({ provider: "cftc", category: "positioning", availableAt: input.fetchedAt });
  });

  it("continues when one public provider fails", async () => {
    const storage = { upsertResearchEvents: vi.fn(async (_userId: number, rows: any[]) => rows.length) };
    const row = mapGdeltArticles(input, [{ seendate: "20260601T130000Z", title: "Markets", url: "https://example.test/a" }])[0]!;
    const report = await backfillPublicContext(storage as any, { userId: 1, start: input.start, end: input.end, sources: ["gdelt", "bls"] }, [
      { name: "gdelt", fetch: vi.fn(async () => [row]) },
      { name: "bls", fetch: vi.fn(async () => { throw new Error("offline"); }) },
    ]);
    expect(report).toMatchObject({ rowsBuilt: 1, upserted: 1, errors: [{ provider: "bls", message: "offline" }] });
  });

  it("persists partial provider rows while reporting isolated window warnings", async () => {
    const storage = { upsertResearchEvents: vi.fn(async (_userId: number, rows: any[]) => rows.length) };
    const row = mapGdeltArticles(input, [{ seendate: "20260601T130000Z", title: "Markets", url: "https://example.test/a" }])[0]!;
    const report = await backfillPublicContext(storage as any, { userId: 1, start: input.start, end: input.end, sources: ["gdelt"] }, [
      { name: "gdelt", fetch: vi.fn(async () => ({ rows: [row], warnings: ["second window: HTTP 429"] })) },
    ]);

    expect(report).toMatchObject({
      rowsBuilt: 1,
      upserted: 1,
      errors: [],
      warnings: [{ provider: "gdelt", message: "second window: HTTP 429" }],
    });
    expect(storage.upsertResearchEvents).toHaveBeenCalledWith(1, [row]);
  });
});
