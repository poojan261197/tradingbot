import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CHART_PAGE_SYMBOLS } from "@shared/chart-symbols";
import {
  computeTradingViewIndicatorSnapshot,
  computeSslHybrid,
  type IndicatorBar,
  type TradingViewIndicatorSnapshot,
} from "@shared/indicators/tradingview-hybrid";
import { DISPLAY_TIMEZONE } from "@shared/toronto-time";
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  ColorType,
  isBusinessDay,
  TickMarkType,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type LineData,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Activity, ArrowLeft, Wifi, WifiOff } from "lucide-react";

type BarRow = { t: string; o: number; h: number; l: number; c: number; v?: number };

const NO_BARS: BarRow[] = [];

interface ChartBarsResponse {
  timeframe: string;
  symbols: string[];
  bars: Record<string, BarRow[]>;
}

function timeframeToSeconds(tf: string): number {
  const m = tf.match(/^(\d+)(Min|Hour)$/);
  if (!m) return 15 * 60;
  const n = parseInt(m[1]!, 10);
  if (m[2] === "Min") return n * 60;
  if (m[2] === "Hour") return n * 3600;
  return 15 * 60;
}

const TZ: Intl.DateTimeFormatOptions = { timeZone: DISPLAY_TIMEZONE };

/**
 * Alpaca bar `t` is UTC; if the string has no zone, JS parses it as local — shift bars and labels wrong.
 */
function parseAlpacaBarUtcMs(iso: string): number {
  const s = iso.trim();
  const hasZone =
    /[zZ]$/.test(s) ||
    /[+-]\d\d:\d\d$/.test(s) ||
    /[+-]\d{4}$/.test(s);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s) && !hasZone) {
    return new Date(`${s.replace(/\.\d+$/, "")}Z`).getTime();
  }
  return new Date(s).getTime();
}

/** Crosshair / localization.timeFormatter (Toronto). */
function formatChartAxisTime(time: Time): string {
  if (typeof time === "number") {
    return new Date(time * 1000).toLocaleString("en-CA", {
      ...TZ,
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  }
  if (typeof time === "string") {
    const d = new Date(time);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleString("en-CA", {
        ...TZ,
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
    }
  }
  if (isBusinessDay(time)) {
    const utc = Date.UTC(time.year, time.month - 1, time.day);
    return new Date(utc).toLocaleDateString("en-CA", {
      ...TZ,
      dateStyle: "medium",
    });
  }
  return "";
}

/**
 * Axis tick labels — v5 uses this for the time scale, not only localization.timeFormatter.
 */
function torontoTickMarkFormatter(
  time: Time,
  tickMarkType: TickMarkType,
  _locale: string,
): string | null {
  if (typeof time === "number") {
    const d = new Date(time * 1000);
    switch (tickMarkType) {
      case TickMarkType.Year:
        return d.toLocaleString("en-CA", { ...TZ, year: "numeric" });
      case TickMarkType.Month:
        return d
          .toLocaleString("en-CA", { ...TZ, month: "short", year: "2-digit" })
          .replace(",", "");
      case TickMarkType.DayOfMonth:
        return d
          .toLocaleString("en-CA", { ...TZ, day: "numeric", month: "short" })
          .replace(",", "");
      case TickMarkType.Time:
      case TickMarkType.TimeWithSeconds:
        return d.toLocaleTimeString("en-CA", {
          ...TZ,
          hour: "2-digit",
          minute: "2-digit",
          ...(tickMarkType === TickMarkType.TimeWithSeconds
            ? { second: "2-digit" }
            : {}),
          hour12: false,
          hourCycle: "h23",
        });
      default:
        return null;
    }
  }
  if (isBusinessDay(time)) {
    const utc = Date.UTC(time.year, time.month - 1, time.day);
    const d = new Date(utc);
    switch (tickMarkType) {
      case TickMarkType.Year:
        return d.toLocaleString("en-CA", { ...TZ, year: "numeric" });
      case TickMarkType.Month:
        return d
          .toLocaleString("en-CA", { ...TZ, month: "short", year: "2-digit" })
          .replace(",", "");
      case TickMarkType.DayOfMonth:
        return d
          .toLocaleString("en-CA", { ...TZ, day: "numeric", month: "short" })
          .replace(",", "");
      default:
        return null;
    }
  }
  return null;
}

function barsToCandles(rows: BarRow[]): CandlestickData[] {
  const sorted = [...rows].sort(
    (a, b) => parseAlpacaBarUtcMs(a.t) - parseAlpacaBarUtcMs(b.t),
  );
  return sorted.map((b) => ({
    time: Math.floor(parseAlpacaBarUtcMs(b.t) / 1000) as UTCTimestamp,
    open: b.o,
    high: b.h,
    low: b.l,
    close: b.c,
  }));
}

function candlesToIndicatorBars(rows: CandlestickData[]): IndicatorBar[] {
  return rows.map((row) => ({
    o: row.open,
    h: row.high,
    l: row.low,
    c: row.close,
    t: typeof row.time === "number" ? new Date(row.time * 1000).toISOString() : String(row.time),
  }));
}

function mapLineSeriesData(
  candles: CandlestickData[],
  values: Array<number | null>,
): LineData<Time>[] {
  return candles.flatMap((candle, index) => {
    const value = values[index];
    return value == null ? [] : [{ time: candle.time, value }];
  });
}

function SymbolCandles({
  symbol,
  initialRows,
  liveTick,
  timeframe,
}: {
  symbol: string;
  initialRows: BarRow[];
  liveTick: { price: number; ts: number } | undefined;
  timeframe: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const baselineSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const sslSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const exitSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const candlesRef = useRef<CandlestickData[]>([]);
  const [indicatorSnapshot, setIndicatorSnapshot] = useState<TradingViewIndicatorSnapshot | null>(null);

  const updateIndicatorState = (candles: CandlestickData[]) => {
    const indicatorBars = candlesToIndicatorBars(candles);
    const snapshot = computeTradingViewIndicatorSnapshot({
      qqeBars: indicatorBars,
      sslBars: indicatorBars,
      qqeTimeframe: timeframe,
      sslTimeframe: timeframe,
    });
    const ssl = computeSslHybrid(indicatorBars);
    baselineSeriesRef.current?.setData(mapLineSeriesData(candles, ssl.series.baseline));
    sslSeriesRef.current?.setData(mapLineSeriesData(candles, ssl.series.ssl1));
    exitSeriesRef.current?.setData(mapLineSeriesData(candles, ssl.series.exitLine));
    setIndicatorSnapshot(snapshot);
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "#09090b" },
        textColor: "#a1a1aa",
      },
      grid: {
        vertLines: { color: "#27272a" },
        horzLines: { color: "#27272a" },
      },
      width: el.clientWidth,
      height: 280,
      timeScale: {
        timeVisible: true,
        secondsVisible: timeframe === "1Min",
        tickMarkFormatter: torontoTickMarkFormatter,
      },
      localization: {
        locale: "en-CA",
        timeFormatter: formatChartAxisTime,
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderVisible: false,
      wickUpColor: "#22c55e",
      wickDownColor: "#ef4444",
    });
    const baselineSeries = chart.addSeries(LineSeries, {
      color: "#00c3ff",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const sslSeries = chart.addSeries(LineSeries, {
      color: "#94a3b8",
      lineWidth: 1,
      lineStyle: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const exitSeries = chart.addSeries(LineSeries, {
      color: "#ff0062",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    seriesRef.current = series;
    baselineSeriesRef.current = baselineSeries;
    sslSeriesRef.current = sslSeries;
    exitSeriesRef.current = exitSeries;

    const ro = new ResizeObserver(() => {
      if (!wrapRef.current || !chartRef.current) return;
      chartRef.current.applyOptions({ width: wrapRef.current.clientWidth });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      baselineSeriesRef.current = null;
      sslSeriesRef.current = null;
      exitSeriesRef.current = null;
      candlesRef.current = [];
    };
  }, [symbol, timeframe]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const cd = barsToCandles(initialRows);
    candlesRef.current = cd;
    series.setData(cd);
    updateIndicatorState(cd);
    chartRef.current?.timeScale().fitContent();
  }, [initialRows]);

  useEffect(() => {
    if (!liveTick || !seriesRef.current) return;
    const P = timeframeToSeconds(timeframe);
    const barUnix = (Math.floor(liveTick.ts / 1000 / P) * P) as UTCTimestamp;
    const price = liveTick.price;
    const series = seriesRef.current;
    const list = candlesRef.current;
    const last = list[list.length - 1];

    if (!last || Number(barUnix) > Number(last.time)) {
      const bar: CandlestickData = {
        time: barUnix,
        open: price,
        high: price,
        low: price,
        close: price,
      };
      candlesRef.current = [...list, bar];
      series.update(bar);
      updateIndicatorState(candlesRef.current);
      return;
    }

    if (Number(last.time) === Number(barUnix)) {
      const bar: CandlestickData = {
        time: barUnix,
        open: last.open,
        high: Math.max(last.high, price),
        low: Math.min(last.low, price),
        close: price,
      };
      candlesRef.current = [...list.slice(0, -1), bar];
      series.update(bar);
      updateIndicatorState(candlesRef.current);
    }
  }, [liveTick, timeframe]);

  return (
    <div className="space-y-2">
      {indicatorSnapshot ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <Badge
            variant="outline"
            className={
              indicatorSnapshot.qqe.upSignal
                ? "border-cyan-500/40 text-cyan-400"
                : indicatorSnapshot.qqe.downSignal
                  ? "border-rose-500/40 text-rose-400"
                  : "border-slate-700/60 text-slate-300"
            }
          >
            {indicatorSnapshot.qqe.upSignal
              ? "QQE UP"
              : indicatorSnapshot.qqe.downSignal
                ? "QQE DOWN"
                : `QQE ${indicatorSnapshot.qqe.bias.toUpperCase()}`}
          </Badge>
          <Badge
            variant="outline"
            className={
              indicatorSnapshot.ssl.baselineBias === "bullish"
                ? "border-cyan-500/40 text-cyan-400"
                : indicatorSnapshot.ssl.baselineBias === "bearish"
                  ? "border-rose-500/40 text-rose-400"
                  : "border-slate-700/60 text-slate-300"
            }
          >
            SSL {indicatorSnapshot.ssl.baselineBias.toUpperCase()}
          </Badge>
          <Badge variant="outline" className="border-slate-700/60 text-slate-300">
            Risk {indicatorSnapshot.ssl.riskLevel.toUpperCase()}
          </Badge>
          <Badge variant="outline" className="border-slate-700/60 text-slate-300">
            Entry {indicatorSnapshot.ssl.entryDistance.toUpperCase()}
          </Badge>
          <span className="text-[10px] text-muted-foreground">{indicatorSnapshot.summary}</span>
        </div>
      ) : null}
      <div
        ref={wrapRef}
        className="w-full min-h-[280px] rounded-md border border-border/60 bg-zinc-950"
      />
    </div>
  );
}

export default function ChartsPage() {
  const [timeframe, setTimeframe] = useState("15Min");
  const [wsState, setWsState] = useState<"connecting" | "open" | "closed">("connecting");
  const [ticks, setTicks] = useState<
    Record<string, { price: number; ts: number }>
  >({});

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["chartBars", timeframe],
    queryFn: async () => {
      const r = await fetch(
        `/api/charts/bars?timeframe=${encodeURIComponent(timeframe)}`,
      );
      if (!r.ok) throw new Error(await r.text());
      return r.json() as Promise<ChartBarsResponse>;
    },
    refetchInterval: 120_000,
  });

  useEffect(() => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/ws/charts`);
    setWsState("connecting");

    ws.onopen = () => setWsState("open");
    ws.onclose = () => setWsState("closed");
    ws.onerror = () => setWsState("closed");

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          ticks?: Record<string, { price: number; ts: number }>;
        };
        if (msg.type === "ticks" && msg.ticks) setTicks(msg.ticks);
      } catch {
        /* ignore */
      }
    };

    return () => ws.close();
  }, []);

  const chartsHref = `${location.origin}${location.pathname}#/`;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 border-b border-border/50 bg-background/95 backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 max-w-[1600px] mx-auto">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" asChild className="gap-1.5">
              <a href={chartsHref}>
                <ArrowLeft className="h-4 w-4" />
                Dashboard
              </a>
            </Button>
            <div>
              <h1 className="text-sm font-semibold tracking-tight">
                Live candle charts
              </h1>
              <p className="text-[11px] text-muted-foreground">
                Alpaca stream → server WebSocket · axis times America/Toronto
                (Eastern)
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={timeframe} onValueChange={setTimeframe}>
              <SelectTrigger className="h-8 w-[120px] text-xs">
                <SelectValue placeholder="Timeframe" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1Min">1 Min</SelectItem>
                <SelectItem value="5Min">5 Min</SelectItem>
                <SelectItem value="15Min">15 Min</SelectItem>
                <SelectItem value="30Min">30 Min</SelectItem>
                <SelectItem value="1Hour">1 Hour</SelectItem>
              </SelectContent>
            </Select>
            <Badge
              variant="outline"
              className={`text-[10px] gap-1 ${wsState === "open" ? "border-green-500/40 text-green-500" : "border-amber-500/40 text-amber-500"}`}
            >
              {wsState === "open" ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              WS {wsState}
            </Badge>
            <Button variant="outline" size="sm" className="h-8 text-xs" asChild>
              <a
                href={`${location.origin}${location.pathname}#/charts`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open this page in new tab
              </a>
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto p-4 space-y-4">
        {isLoading && (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            <Activity className="h-4 w-4 animate-pulse" />
            Loading historical bars…
          </p>
        )}
        {isError && (
          <p className="text-sm text-destructive">
            {(error as Error).message}{" "}
            <Button variant="ghost" className="h-auto p-0 underline" onClick={() => refetch()}>
              Retry
            </Button>
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {CHART_PAGE_SYMBOLS.map((sym) => (
            <Card key={sym} className="border-border/60 bg-card/50">
              <CardHeader className="py-3 px-4">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-sm font-mono">{sym}</CardTitle>
                  {ticks[sym] != null && (
                    <span className="text-xs tabular-nums text-muted-foreground">
                      Last {ticks[sym]!.price.toFixed(2)}
                    </span>
                  )}
                </div>
              </CardHeader>
              <CardContent className="px-3 pb-3 pt-0">
                <SymbolCandles
                  symbol={sym}
                  initialRows={
                    data?.timeframe === timeframe
                      ? (data.bars[sym] ?? NO_BARS)
                      : NO_BARS
                  }
                  liveTick={ticks[sym]}
                  timeframe={timeframe}
                />
              </CardContent>
            </Card>
          ))}
        </div>
      </main>
    </div>
  );
}
