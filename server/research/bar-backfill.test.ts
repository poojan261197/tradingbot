import { afterEach, describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  backfillAlpacaResearchBars,
  normalizeResearchBarTimeframeInput,
  type AlpacaResearchBarClient,
} from "./bar-backfill";

function fakeClient(overrides?: Partial<AlpacaResearchBarClient>): AlpacaResearchBarClient {
  return {
    ensureCredentials: vi.fn(async () => undefined),
    getStockBarsRange: vi.fn(async (symbols: string[]) => {
      const symbol = symbols[0]!;
      return new Map([
        [
          symbol,
          [
            { t: "2026-01-02T14:30:00.000Z", o: 100, h: 101, l: 99, c: 100.5, v: 1000, n: 4, vw: 100.25 },
            { t: "2026-01-02T14:35:00.000Z", o: 100.5, h: 102, l: 100, c: 101.5, v: 2000, n: 6, vw: 101.1 },
          ],
        ],
      ]);
    }),
    getCryptoBarsRange: vi.fn(async (symbols: string[]) => {
      const symbol = symbols[0]!;
      return new Map([
        [
          symbol,
          [
            { t: "2026-01-02T00:00:00.000Z", o: 40000, h: 40100, l: 39900, c: 40050, v: 12, n: 8, vw: 40020 },
          ],
        ],
      ]);
    }),
    ...overrides,
  };
}

describe("research bar backfill", () => {
  afterEach(() => {
    delete process.env.RESEARCH_ALPACA_ENABLED;
    vi.useRealTimers();
  });

  it("normalizes 30-minute timeframe aliases for opening-range research", () => {
    expect(normalizeResearchBarTimeframeInput("30min")).toBe("30Min");
    expect(normalizeResearchBarTimeframeInput("30Min")).toBe("30Min");
  });

  it("upserts and deduplicates Alpaca bars with source metadata", async () => {
    const storage = new MemStorage();
    const client = fakeClient();

    const first = await backfillAlpacaResearchBars(storage, {
      userId: 1,
      symbols: ["AAPL"],
      timeframe: "5Min",
      start: "2026-01-02",
      end: "2026-01-02",
      source: "alpaca",
    }, client);
    const second = await backfillAlpacaResearchBars(storage, {
      userId: 1,
      symbols: ["AAPL"],
      timeframe: "5Min",
      start: "2026-01-02",
      end: "2026-01-02",
      source: "alpaca",
    }, client);

    const rows = await storage.getResearchMarketBars(1, {
      symbol: "AAPL",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-01-02T00:00:00.000Z",
      endIso: "2026-01-02T23:59:59.999Z",
    });

    expect(first.totalFetched).toBe(2);
    expect(second.totalUpserted).toBe(0);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.availableAt).toBe(rows[0]!.timestamp);
    expect(JSON.parse(rows[0]!.qualityFlagsJson ?? "{}")).toMatchObject({
      provider: "alpaca",
      source: "alpaca",
      timeframe: "5Min",
      requestedStart: "2026-01-02T00:00:00.000Z",
    });
  });

  it("rejects invalid symbols and timeframes before fetching", async () => {
    const storage = new MemStorage();
    const client = fakeClient();

    await expect(
      backfillAlpacaResearchBars(storage, {
        userId: 1,
        symbols: ["AAPL;DROP"],
        timeframe: "5Min",
        start: "2026-01-02",
        end: "2026-01-03",
      }, client),
    ).rejects.toThrow("Invalid stock symbol");

    await expect(
      backfillAlpacaResearchBars(storage, {
        userId: 1,
        symbols: ["AAPL"],
        timeframe: "2Hour",
        start: "2026-01-02",
        end: "2026-01-03",
      }, client),
    ).rejects.toThrow("Invalid timeframe");

    expect(client.ensureCredentials).not.toHaveBeenCalled();
  });

  it("fails cleanly when Alpaca is disabled or credentials are missing", async () => {
    const storage = new MemStorage();
    process.env.RESEARCH_ALPACA_ENABLED = "false";
    await expect(
      backfillAlpacaResearchBars(storage, {
        userId: 1,
        symbols: ["AAPL"],
        timeframe: "1Day",
        start: "2026-01-02",
        end: "2026-01-03",
      }, fakeClient()),
    ).rejects.toThrow("disabled");

    process.env.RESEARCH_ALPACA_ENABLED = "true";
    await expect(
      backfillAlpacaResearchBars(storage, {
        userId: 1,
        symbols: ["AAPL"],
        timeframe: "1Day",
        start: "2026-01-02",
        end: "2026-01-03",
      }, fakeClient({ ensureCredentials: vi.fn(async () => { throw new Error("missing credentials"); }) })),
    ).rejects.toThrow("missing credentials");
  });

  it("reports partial symbol fetch failures without corrupting existing rows", async () => {
    const storage = new MemStorage();
    const client = fakeClient({
      getStockBarsRange: vi.fn(async (symbols: string[]) => {
        const symbol = symbols[0]!;
        if (symbol === "MSFT") throw new Error("provider timeout");
        return new Map([
          [
            symbol,
            [{ t: "2026-01-02T14:30:00.000Z", o: 10, h: 11, l: 9, c: 10.5, v: 100, n: 1, vw: 10.2 }],
          ],
        ]);
      }),
    });

    await storage.upsertResearchMarketBars(1, [{
      userId: 1,
      symbol: "MSFT",
      assetType: "stock",
      timeframe: "5Min",
      source: "alpaca",
      timestamp: "2026-01-02T14:30:00.000Z",
      open: 1,
      high: 1,
      low: 1,
      close: 1,
      volume: 1,
      vwap: null,
      tradeCount: null,
      availableAt: "2026-01-02T14:30:00.000Z",
      fetchedAt: "2026-01-01T00:00:00.000Z",
      qualityFlagsJson: JSON.stringify({ preexisting: true }),
    }]);

    const report = await backfillAlpacaResearchBars(storage, {
      userId: 1,
      symbols: ["AAPL", "MSFT"],
      timeframe: "5Min",
      start: "2026-01-02",
      end: "2026-01-02",
    }, client);

    const msftRows = await storage.getResearchMarketBars(1, {
      symbol: "MSFT",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-01-02T00:00:00.000Z",
      endIso: "2026-01-02T23:59:59.999Z",
    });

    expect(report.succeeded.map((row) => row.symbol)).toEqual(["AAPL"]);
    expect(report.failed).toEqual([{ symbol: "MSFT", error: "provider timeout" }]);
    expect(msftRows).toHaveLength(1);
    expect(JSON.parse(msftRows[0]!.qualityFlagsJson ?? "{}")).toMatchObject({ preexisting: true });
  });

  it("backs off and retries Alpaca 429 rate limits without restarting completed symbols", async () => {
    vi.useFakeTimers();
    const storage = new MemStorage();
    let aaplCalls = 0;
    const logger = vi.fn();
    const client = fakeClient({
      getStockBarsRange: vi.fn(async (symbols: string[]) => {
        const symbol = symbols[0]!;
        if (symbol === "AAPL") {
          aaplCalls += 1;
          if (aaplCalls === 1) {
            const error = new Error("429 Too Many Requests");
            (error as Error & { status: number }).status = 429;
            throw error;
          }
        }
        return new Map([
          [
            symbol,
            [{ t: "2026-01-02T14:30:00.000Z", o: 10, h: 11, l: 9, c: 10.5, v: 100, n: 1, vw: 10.2 }],
          ],
        ]);
      }),
    });

    const promise = backfillAlpacaResearchBars(storage, {
      userId: 1,
      symbols: ["AAPL"],
      timeframe: "5Min",
      start: "2026-01-02",
      end: "2026-01-02",
      logger,
    }, client);

    await vi.waitFor(() => expect(client.getStockBarsRange).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(2_000);
    const report = await promise;

    expect(report.failed).toHaveLength(0);
    expect(report.totalFetched).toBe(1);
    expect(client.getStockBarsRange).toHaveBeenCalledTimes(2);
    expect(logger).toHaveBeenCalledWith(expect.stringContaining("rate limit"));
    expect(logger).toHaveBeenCalledWith("Backfilled AAPL 5min: 1 bars");
  });

  it("fills older missing history when only recent bars exist", async () => {
    const storage = new MemStorage();
    await storage.upsertResearchMarketBars(1, [{
      userId: 1,
      symbol: "AAPL",
      assetType: "stock",
      timeframe: "5Min",
      source: "alpaca",
      timestamp: "2026-01-03T14:30:00.000Z",
      open: 2,
      high: 2,
      low: 2,
      close: 2,
      volume: 2,
      vwap: null,
      tradeCount: null,
      availableAt: "2026-01-03T14:30:00.000Z",
      fetchedAt: "2026-01-03T15:00:00.000Z",
      qualityFlagsJson: JSON.stringify({ recentOnly: true }),
    }]);
    const client = fakeClient({
      getStockBarsRange: vi.fn(async () => new Map([
        [
          "AAPL",
          [
            { t: "2026-01-02T14:30:00.000Z", o: 10, h: 11, l: 9, c: 10.5, v: 100, n: 1, vw: 10.2 },
            { t: "2026-01-03T14:30:00.000Z", o: 12, h: 13, l: 11, c: 12.5, v: 200, n: 2, vw: 12.2 },
          ],
        ],
      ])),
    });

    const report = await backfillAlpacaResearchBars(storage, {
      userId: 1,
      symbols: ["AAPL"],
      timeframe: "5Min",
      start: "2026-01-02",
      end: "2026-01-03",
    }, client);
    const rows = await storage.getResearchMarketBars(1, {
      symbol: "AAPL",
      timeframe: "5Min",
      source: "alpaca",
      startIso: "2026-01-02T00:00:00.000Z",
      endIso: "2026-01-03T23:59:59.999Z",
    });

    expect(report.totalFetched).toBe(2);
    expect(rows).toHaveLength(2);
    expect(client.getStockBarsRange).toHaveBeenCalledWith(
      ["AAPL"],
      "5Min",
      "2026-01-02T00:00:00.000Z",
      "2026-01-03T23:59:59.999Z",
      1,
      { feed: "sip", adjustment: "all" },
    );
  });

  it("routes crypto symbols through the crypto bar fetcher", async () => {
    const storage = new MemStorage();
    const client = fakeClient();

    const report = await backfillAlpacaResearchBars(storage, {
      userId: 1,
      symbols: ["BTC/USD"],
      timeframe: "1Min",
      start: "2026-01-02",
      end: "2026-01-02",
    }, client);

    expect(client.getCryptoBarsRange).toHaveBeenCalledOnce();
    expect(report.succeeded[0]).toMatchObject({
      symbol: "BTC/USD",
      assetType: "crypto",
      fetched: 1,
    });
  });
});
