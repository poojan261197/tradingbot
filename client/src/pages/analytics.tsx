import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DISPLAY_TIMEZONE } from "@shared/toronto-time";
import { TopNav } from "@/components/top-nav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
} from "lucide-react";

type RangeOption = "30" | "90" | "365" | "all";
type TradeSortBy = "entryTime" | "profitLoss" | "holdMinutes";
type TradeSortDir = "asc" | "desc";
type TradeOutcomeFilter = "all" | "win" | "loss" | "breakeven";

interface PerformanceSummary {
  totalTrades: number;
  totalPnL: number;
  winRate: number;
  avgPnL: number;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  avgHoldMinutes: number;
  bestDay: { date: string; pnl: number };
  worstDay: { date: string; pnl: number };
  bestTrade: { symbol: string; pnl: number };
  worstTrade: { symbol: string; pnl: number };
  currentStreak: { type: "win" | "loss"; count: number };
}

interface DailyPnL {
  date: string;
  totalPnL: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  cumulativePnL: number;
  bestTrade: number;
  worstTrade: number;
}

interface StrategyBreakdown {
  strategy: string;
  tradeCount: number;
  winRate: number;
  avgPnL: number;
  totalPnL: number;
  avgHoldMinutes: number;
  expectancy: number;
  bestTrade: number;
  worstTrade: number;
  sharpeProxy: number;
}

interface WinRateTimeSeries {
  date: string;
  rollingWinRate: number;
  tradeCount: number;
}

interface TradeLogEntry {
  id: number;
  symbol: string;
  strategy: string;
  side: string;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  profitLoss: number;
  profitLossPct: number;
  holdMinutes: number;
  regime: string;
  mlProbability: number | null;
  outcome: "win" | "loss" | "breakeven";
  featureSnapshot: Record<string, unknown> | null;
  signalStrength: number | null;
  signalDirection: "bullish" | "bearish" | "neutral";
  circuitBreaker: {
    date: string;
    status: string;
    tripReason: string | null;
    tripTime: string | null;
    resumeTime: string | null;
  } | null;
  shadowEvaluation: {
    liveModel: string;
    liveProbability: number;
    liveDecision: string;
    heuristicProbability: number;
    heuristicDecision: string;
    logisticProbability: number | null;
    logisticDecision: string | null;
    agreedOnDecision: boolean;
    outcome: string | null;
  } | null;
}

interface TradeLogResponse {
  trades: TradeLogEntry[];
  total: number;
  page: number;
}

interface CumulativeTradePoint {
  tradeNumber: number;
  label: string;
  cumulativePnL: number;
}

interface DrawdownSegment {
  start: number;
  end: number;
}

const RANGE_LABELS: Record<RangeOption, string> = {
  "30": "30D",
  "90": "90D",
  "365": "1Y",
  all: "All",
};

const STRATEGY_OPTIONS = ["all", "momentum", "sentiment", "mean_reversion", "options"] as const;
const OUTCOME_OPTIONS: TradeOutcomeFilter[] = ["all", "win", "loss", "breakeven"];

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json() as Promise<T>;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2,
  }).format(value);
}

function formatSignedCurrency(value: number): string {
  const formatted = formatCurrency(Math.abs(value));
  return value >= 0 ? `+${formatted}` : `-${formatted}`;
}

function formatPct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

function formatSignedPct(value: number, digits = 1): string {
  const pct = Math.abs(value).toFixed(digits);
  return value >= 0 ? `+${pct}%` : `-${pct}%`;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatDateLabel(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString("en-CA", {
    timeZone: DISPLAY_TIMEZONE,
    month: "short",
    day: "numeric",
  });
}

function formatStrategyLabel(strategy: string): string {
  if (strategy === "mean_reversion") return "Mean Reversion";
  if (strategy === "momentum") return "Momentum";
  if (strategy === "sentiment") return "Sentiment";
  if (strategy === "options") return "Options";
  return strategy;
}

function getWinRateTone(winRate: number): string {
  if (winRate > 0.55) return "text-green-500";
  if (winRate < 0.45) return "text-red-500";
  return "text-amber-500";
}

function getMetricTone(value: number): string {
  return value >= 0 ? "text-green-500" : "text-red-500";
}

function getOutcomeRowTone(outcome: TradeLogEntry["outcome"]): string {
  if (outcome === "win") return "bg-green-500/5";
  if (outcome === "loss") return "bg-red-500/5";
  return "";
}

function getRegimeBadgeTone(regime: string): string {
  if (regime === "trending") return "border-green-500/30 text-green-500";
  if (regime === "ranging") return "border-amber-500/30 text-amber-500";
  if (regime === "volatile") return "border-red-500/30 text-red-500";
  return "border-border/60 text-muted-foreground";
}

function buildCumulativeTrades(trades: TradeLogEntry[]): CumulativeTradePoint[] {
  let cumulativePnL = 0;
  return trades.map((trade, index) => {
    cumulativePnL += trade.profitLoss;
    return {
      tradeNumber: index + 1,
      label: `${index + 1}`,
      cumulativePnL: Math.round(cumulativePnL * 100) / 100,
    };
  });
}

function buildDrawdownSegments(points: CumulativeTradePoint[]): DrawdownSegment[] {
  const segments: DrawdownSegment[] = [];
  let peak = Number.NEGATIVE_INFINITY;
  let activeStart: number | null = null;

  for (const point of points) {
    if (point.cumulativePnL >= peak) {
      peak = point.cumulativePnL;
      if (activeStart != null) {
        segments.push({ start: activeStart, end: point.tradeNumber });
        activeStart = null;
      }
      continue;
    }

    if (activeStart == null) {
      activeStart = point.tradeNumber - 1 <= 0 ? point.tradeNumber : point.tradeNumber - 1;
    }
  }

  if (activeStart != null && points.length > 0) {
    segments.push({ start: activeStart, end: points[points.length - 1]!.tradeNumber });
  }

  return segments;
}

function getDateFromRange(range: RangeOption): string | null {
  if (range === "all") return null;
  const date = new Date();
  date.setDate(date.getDate() - (Number(range) - 1));
  return date.toISOString().slice(0, 10);
}

function buildQueryString(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === "") continue;
    search.set(key, String(value));
  }
  const raw = search.toString();
  return raw ? `?${raw}` : "";
}

function SortButton(props: {
  label: string;
  sortKey: TradeSortBy;
  currentSortBy: TradeSortBy;
  currentSortDir: TradeSortDir;
  onToggle: (sortKey: TradeSortBy) => void;
}) {
  const active = props.currentSortBy === props.sortKey;
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
      onClick={() => props.onToggle(props.sortKey)}
    >
      {props.label}
      {active ? (
        props.currentSortDir === "asc" ? (
          <ArrowUp className="h-3.5 w-3.5" />
        ) : (
          <ArrowDown className="h-3.5 w-3.5" />
        )
      ) : (
        <ArrowUpDown className="h-3.5 w-3.5 opacity-50" />
      )}
    </button>
  );
}

function SummaryCard(props: {
  title: string;
  value: string;
  subtitle?: string;
  tone?: string;
}) {
  return (
    <Card className="border-border/60 bg-card/50">
      <CardContent className="p-4">
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          {props.title}
        </p>
        <p className={`mt-2 text-xl font-semibold ${props.tone ?? ""}`}>{props.value}</p>
        {props.subtitle ? (
          <p className="mt-1 text-xs text-muted-foreground">{props.subtitle}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function AnalyticsPage() {
  const [dailyRange, setDailyRange] = useState<RangeOption>("all");
  const [strategyRange, setStrategyRange] = useState<RangeOption>("90");
  const [winRateWindow, setWinRateWindow] = useState("10");
  const [page, setPage] = useState(1);
  const [strategyFilter, setStrategyFilter] = useState<string>("all");
  const [outcomeFilter, setOutcomeFilter] = useState<TradeOutcomeFilter>("all");
  const [symbolFilter, setSymbolFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortBy, setSortBy] = useState<TradeSortBy>("entryTime");
  const [sortDir, setSortDir] = useState<TradeSortDir>("desc");
  const [expandedTradeId, setExpandedTradeId] = useState<number | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["performance-summary"],
    queryFn: () => fetchJson<PerformanceSummary>("/api/analytics/performance/summary"),
  });

  const dailyQuery = useQuery({
    queryKey: ["performance-daily", dailyRange],
    queryFn: () =>
      fetchJson<DailyPnL[]>(
        `/api/analytics/performance/daily${buildQueryString({ days: dailyRange })}`,
      ),
  });

  const winRateQuery = useQuery({
    queryKey: ["performance-winrate", winRateWindow],
    queryFn: () =>
      fetchJson<WinRateTimeSeries[]>(
        `/api/analytics/performance/winrate${buildQueryString({ window: winRateWindow })}`,
      ),
  });

  const strategyQuery = useQuery({
    queryKey: ["performance-strategies", strategyRange],
    queryFn: () =>
      fetchJson<StrategyBreakdown[]>(
        `/api/analytics/performance/strategies${buildQueryString({ days: strategyRange })}`,
      ),
  });

  const cumulativeTradesQuery = useQuery({
    queryKey: ["performance-trades-chart", dailyRange],
    queryFn: () =>
      fetchJson<TradeLogResponse>(
        `/api/analytics/performance/trades${buildQueryString({
          page: 1,
          limit: 1000,
          sortBy: "entryTime",
          sortDir: "asc",
          dateFrom: getDateFromRange(dailyRange),
        })}`,
      ),
  });

  const tradeLogQuery = useQuery({
    queryKey: [
      "performance-trades",
      page,
      strategyFilter,
      outcomeFilter,
      symbolFilter,
      dateFrom,
      dateTo,
      sortBy,
      sortDir,
    ],
    queryFn: () =>
      fetchJson<TradeLogResponse>(
        `/api/analytics/performance/trades${buildQueryString({
          page,
          limit: 50,
          strategy: strategyFilter === "all" ? null : strategyFilter,
          outcome: outcomeFilter === "all" ? null : outcomeFilter,
          symbol: symbolFilter || null,
          dateFrom: dateFrom || null,
          dateTo: dateTo || null,
          sortBy,
          sortDir,
        })}`,
      ),
  });

  const summary = summaryQuery.data;
  const dailyRows = dailyQuery.data ?? [];
  const strategyRows = strategyQuery.data ?? [];
  const tradeRows = tradeLogQuery.data?.trades ?? [];
  const totalTradePages = Math.max(1, Math.ceil((tradeLogQuery.data?.total ?? 0) / 50));

  const cumulativeRows = useMemo(
    () => buildCumulativeTrades(cumulativeTradesQuery.data?.trades ?? []),
    [cumulativeTradesQuery.data?.trades],
  );
  const drawdownSegments = useMemo(
    () => buildDrawdownSegments(cumulativeRows),
    [cumulativeRows],
  );

  const strategyChartRows = useMemo(
    () =>
      strategyRows.map((row) => ({
        strategy: formatStrategyLabel(row.strategy),
        winRatePct: Math.round(row.winRate * 1000) / 10,
        avgPnL: row.avgPnL,
        expectancy: row.expectancy,
      })),
    [strategyRows],
  );

  const bestStrategyValues = useMemo(
    () => ({
      winRate: Math.max(...strategyRows.map((row) => row.winRate), 0),
      avgPnL: Math.max(...strategyRows.map((row) => row.avgPnL), Number.NEGATIVE_INFINITY),
      totalPnL: Math.max(...strategyRows.map((row) => row.totalPnL), Number.NEGATIVE_INFINITY),
      expectancy: Math.max(...strategyRows.map((row) => row.expectancy), Number.NEGATIVE_INFINITY),
      sharpeProxy: Math.max(...strategyRows.map((row) => row.sharpeProxy), Number.NEGATIVE_INFINITY),
    }),
    [strategyRows],
  );

  const toggleSort = (nextSortBy: TradeSortBy) => {
    if (sortBy === nextSortBy) {
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortBy(nextSortBy);
    setSortDir(nextSortBy === "entryTime" ? "desc" : "asc");
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopNav
        title="Performance analytics"
        subtitle="Closed-trade performance, strategy attribution, and historical trade review"
      >
        <Badge variant="outline" className="text-[10px] uppercase tracking-[0.18em]">
          Read-only analytics
        </Badge>
      </TopNav>

      <main className="max-w-[1600px] mx-auto p-4 space-y-6">
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-7">
          <SummaryCard
            title="Total P&L"
            value={summary ? formatSignedCurrency(summary.totalPnL) : "—"}
            subtitle={summary ? `Avg ${formatSignedCurrency(summary.avgPnL)} / trade` : undefined}
            tone={summary ? getMetricTone(summary.totalPnL) : undefined}
          />
          <SummaryCard
            title="Win Rate"
            value={summary ? formatPct(summary.winRate, 1) : "—"}
            subtitle={summary ? `${summary.totalTrades} closed trades` : undefined}
            tone={summary ? getWinRateTone(summary.winRate) : undefined}
          />
          <SummaryCard
            title="Trades"
            value={summary ? String(summary.totalTrades) : "—"}
            subtitle={summary ? `${summary.bestTrade.symbol} best trade` : undefined}
          />
          <SummaryCard
            title="Profit Factor"
            value={summary ? summary.profitFactor.toFixed(2) : "—"}
            subtitle={summary ? `Expectancy ${formatSignedCurrency(summary.expectancy)}` : undefined}
          />
          <SummaryCard
            title="Max Drawdown"
            value={
              summary
                ? `${formatSignedCurrency(-summary.maxDrawdown)} (${formatPct(summary.maxDrawdownPct, 1)})`
                : "—"
            }
            subtitle={summary ? `Worst day ${formatSignedCurrency(summary.worstDay.pnl)}` : undefined}
            tone={summary ? "text-red-500" : undefined}
          />
          <SummaryCard
            title="Avg Hold"
            value={summary ? `${Math.round(summary.avgHoldMinutes)} min` : "—"}
            subtitle={summary ? `Avg win ${formatSignedCurrency(summary.avgWin)}` : undefined}
          />
          <SummaryCard
            title="Current Streak"
            value={
              summary
                ? `${summary.currentStreak.count}${summary.currentStreak.type === "win" ? "W" : "L"}`
                : "—"
            }
            subtitle={summary ? `Avg loss ${formatSignedCurrency(summary.avgLoss)}` : undefined}
            tone={summary ? (summary.currentStreak.type === "win" ? "text-green-500" : "text-red-500") : undefined}
          />
        </section>

        <section className="grid gap-4 xl:grid-cols-2">
          <Card className="border-border/60 bg-card/50">
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div>
                <CardTitle>Daily P&amp;L</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Bar view of realized P&amp;L by Toronto trading day.
                </p>
              </div>
              <Select value={dailyRange} onValueChange={(value) => setDailyRange(value as RangeOption)}>
                <SelectTrigger className="h-8 w-[100px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(RANGE_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis dataKey="date" tickFormatter={formatDateLabel} minTickGap={24} />
                  <YAxis tickFormatter={(value) => formatCurrency(Number(value))} />
                  <Tooltip
                    formatter={(value: number) => formatSignedCurrency(Number(value))}
                    labelFormatter={(label: string) => formatDateLabel(label)}
                    contentStyle={{ backgroundColor: "#09090b", borderColor: "rgba(255,255,255,0.12)" }}
                  />
                  <Bar dataKey="totalPnL" radius={[6, 6, 0, 0]}>
                    {dailyRows.map((row) => (
                      <Cell
                        key={row.date}
                        fill={row.totalPnL >= 0 ? "rgba(34,197,94,0.8)" : "rgba(239,68,68,0.8)"}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card className="border-border/60 bg-card/50">
            <CardHeader>
              <CardTitle>Cumulative P&amp;L</CardTitle>
              <p className="text-xs text-muted-foreground">
                Running closed-trade total, indexed by trade number.
              </p>
            </CardHeader>
            <CardContent className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={cumulativeRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis dataKey="tradeNumber" tickFormatter={(value) => `#${value}`} />
                  <YAxis tickFormatter={(value) => formatCurrency(Number(value))} />
                  <Tooltip
                    formatter={(value: number) => formatSignedCurrency(Number(value))}
                    labelFormatter={(label) => `Trade #${label}`}
                    contentStyle={{ backgroundColor: "#09090b", borderColor: "rgba(255,255,255,0.12)" }}
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                  {drawdownSegments.map((segment) => (
                    <ReferenceArea
                      key={`${segment.start}-${segment.end}`}
                      x1={segment.start}
                      x2={segment.end}
                      fill="rgba(239,68,68,0.08)"
                      strokeOpacity={0}
                    />
                  ))}
                  <defs>
                    <linearGradient id="cumulativeFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(34,197,94,0.35)" />
                      <stop offset="100%" stopColor="rgba(34,197,94,0.03)" />
                    </linearGradient>
                  </defs>
                  <Area
                    type="monotone"
                    dataKey="cumulativePnL"
                    stroke="rgba(34,197,94,0.95)"
                    fill="url(#cumulativeFill)"
                    strokeWidth={2}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </section>

        <section>
          <Card className="border-border/60 bg-card/50">
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div>
                <CardTitle>Win Rate Over Time</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Rolling win rate across the closed-trade sequence.
                </p>
              </div>
              <Select value={winRateWindow} onValueChange={setWinRateWindow}>
                <SelectTrigger className="h-8 w-[100px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="5">5 trades</SelectItem>
                  <SelectItem value="10">10 trades</SelectItem>
                  <SelectItem value="20">20 trades</SelectItem>
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={winRateQuery.data ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis dataKey="tradeCount" tickFormatter={(value) => `#${value}`} />
                  <YAxis
                    domain={[0, 1]}
                    tickFormatter={(value) => `${Math.round(Number(value) * 100)}%`}
                  />
                  <Tooltip
                    formatter={(value: number) => formatPct(Number(value), 1)}
                    labelFormatter={(label) => `Trade #${label}`}
                    contentStyle={{ backgroundColor: "#09090b", borderColor: "rgba(255,255,255,0.12)" }}
                  />
                  <ReferenceLine y={0.5} stroke="rgba(245,158,11,0.8)" strokeDasharray="4 4" />
                  <Line
                    type="monotone"
                    dataKey="rollingWinRate"
                    stroke="rgba(59,130,246,0.95)"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </section>

        <section className="grid gap-4 xl:grid-cols-[1.3fr_0.9fr]">
          <Card className="border-border/60 bg-card/50">
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div>
                <CardTitle>Strategy Breakdown</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Closed-trade performance by strategy.
                </p>
              </div>
              <Select value={strategyRange} onValueChange={(value) => setStrategyRange(value as RangeOption)}>
                <SelectTrigger className="h-8 w-[100px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(RANGE_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Strategy</TableHead>
                    <TableHead>Trades</TableHead>
                    <TableHead>Win Rate</TableHead>
                    <TableHead>Avg P&amp;L</TableHead>
                    <TableHead>Total P&amp;L</TableHead>
                    <TableHead>Expectancy</TableHead>
                    <TableHead>Sharpe</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {strategyRows.map((row) => (
                    <TableRow key={row.strategy}>
                      <TableCell className="font-medium">{formatStrategyLabel(row.strategy)}</TableCell>
                      <TableCell>{row.tradeCount}</TableCell>
                      <TableCell className={row.winRate === bestStrategyValues.winRate ? "text-green-500" : getWinRateTone(row.winRate)}>
                        {formatPct(row.winRate, 1)}
                      </TableCell>
                      <TableCell className={row.avgPnL === bestStrategyValues.avgPnL ? "text-green-500" : getMetricTone(row.avgPnL)}>
                        {formatSignedCurrency(row.avgPnL)}
                      </TableCell>
                      <TableCell className={row.totalPnL === bestStrategyValues.totalPnL ? "text-green-500" : getMetricTone(row.totalPnL)}>
                        {formatSignedCurrency(row.totalPnL)}
                      </TableCell>
                      <TableCell className={row.expectancy === bestStrategyValues.expectancy ? "text-green-500" : getMetricTone(row.expectancy)}>
                        {formatSignedCurrency(row.expectancy)}
                      </TableCell>
                      <TableCell className={row.sharpeProxy === bestStrategyValues.sharpeProxy ? "text-green-500" : ""}>
                        {row.sharpeProxy.toFixed(2)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="border-border/60 bg-card/50">
            <CardHeader>
              <CardTitle>Strategy Comparison</CardTitle>
              <p className="text-xs text-muted-foreground">
                Win rate uses the left axis; P&amp;L and expectancy use the right axis.
              </p>
            </CardHeader>
            <CardContent className="h-[360px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={strategyChartRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis dataKey="strategy" />
                  <YAxis yAxisId="percent" orientation="left" tickFormatter={(value) => `${value}%`} />
                  <YAxis yAxisId="money" orientation="right" tickFormatter={(value) => formatCurrency(Number(value))} />
                  <Tooltip
                    formatter={(value: number, name: string) => {
                      if (name === "Win Rate") return `${Number(value).toFixed(1)}%`;
                      return formatSignedCurrency(Number(value));
                    }}
                    contentStyle={{ backgroundColor: "#09090b", borderColor: "rgba(255,255,255,0.12)" }}
                  />
                  <Legend />
                  <Bar yAxisId="percent" dataKey="winRatePct" name="Win Rate" fill="rgba(34,197,94,0.85)" radius={[4, 4, 0, 0]} />
                  <Bar yAxisId="money" dataKey="avgPnL" name="Avg P&L" fill="rgba(59,130,246,0.85)" radius={[4, 4, 0, 0]} />
                  <Bar yAxisId="money" dataKey="expectancy" name="Expectancy" fill="rgba(245,158,11,0.85)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </section>

        <section>
          <Card className="border-border/60 bg-card/50">
            <CardHeader>
              <CardTitle>Trade Log</CardTitle>
              <p className="text-xs text-muted-foreground">
                Filter, sort, and inspect every closed trade with feature, regime, and shadow-model context.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
                <Select
                  value={strategyFilter}
                  onValueChange={(value) => {
                    setStrategyFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Strategy" />
                  </SelectTrigger>
                  <SelectContent>
                    {STRATEGY_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option === "all" ? "All strategies" : formatStrategyLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={outcomeFilter}
                  onValueChange={(value) => {
                    setOutcomeFilter(value as TradeOutcomeFilter);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Outcome" />
                  </SelectTrigger>
                  <SelectContent>
                    {OUTCOME_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option === "all" ? "All outcomes" : option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Input
                  value={symbolFilter}
                  onChange={(event) => {
                    setSymbolFilter(event.target.value.toUpperCase());
                    setPage(1);
                  }}
                  placeholder="Symbol"
                  className="h-9 text-xs"
                />

                <Input
                  type="date"
                  value={dateFrom}
                  onChange={(event) => {
                    setDateFrom(event.target.value);
                    setPage(1);
                  }}
                  className="h-9 text-xs"
                />

                <Input
                  type="date"
                  value={dateTo}
                  onChange={(event) => {
                    setDateTo(event.target.value);
                    setPage(1);
                  }}
                  className="h-9 text-xs"
                />

                <Button
                  variant="outline"
                  className="h-9 text-xs"
                  onClick={() => {
                    setStrategyFilter("all");
                    setOutcomeFilter("all");
                    setSymbolFilter("");
                    setDateFrom("");
                    setDateTo("");
                    setSortBy("entryTime");
                    setSortDir("desc");
                    setPage(1);
                  }}
                >
                  Reset filters
                </Button>
              </div>

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead />
                    <TableHead>
                      <SortButton
                        label="Date/Time"
                        sortKey="entryTime"
                        currentSortBy={sortBy}
                        currentSortDir={sortDir}
                        onToggle={toggleSort}
                      />
                    </TableHead>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Strategy</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Exit</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>
                      <SortButton
                        label="P&L"
                        sortKey="profitLoss"
                        currentSortBy={sortBy}
                        currentSortDir={sortDir}
                        onToggle={toggleSort}
                      />
                    </TableHead>
                    <TableHead>P&amp;L%</TableHead>
                    <TableHead>
                      <SortButton
                        label="Hold"
                        sortKey="holdMinutes"
                        currentSortBy={sortBy}
                        currentSortDir={sortDir}
                        onToggle={toggleSort}
                      />
                    </TableHead>
                    <TableHead>Regime</TableHead>
                    <TableHead>ML Prob</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tradeRows.map((trade) => {
                    const expanded = expandedTradeId === trade.id;
                    return (
                      <Fragment key={trade.id}>
                        <TableRow key={trade.id} className={getOutcomeRowTone(trade.outcome)}>
                          <TableCell className="w-10">
                            <button
                              type="button"
                              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                              onClick={() => setExpandedTradeId(expanded ? null : trade.id)}
                            >
                              {expanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </button>
                          </TableCell>
                          <TableCell>{formatDateTime(trade.entryTime)}</TableCell>
                          <TableCell className="font-medium">{trade.symbol}</TableCell>
                          <TableCell>{formatStrategyLabel(trade.strategy)}</TableCell>
                          <TableCell className="uppercase">{trade.side}</TableCell>
                          <TableCell>{trade.entryPrice.toFixed(2)}</TableCell>
                          <TableCell>{trade.exitPrice.toFixed(2)}</TableCell>
                          <TableCell>{trade.quantity}</TableCell>
                          <TableCell className={getMetricTone(trade.profitLoss)}>
                            {formatSignedCurrency(trade.profitLoss)}
                          </TableCell>
                          <TableCell className={getMetricTone(trade.profitLossPct)}>
                            {formatSignedPct(trade.profitLossPct, 2)}
                          </TableCell>
                          <TableCell>{Math.round(trade.holdMinutes)} min</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={getRegimeBadgeTone(trade.regime)}>
                              {trade.regime}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {trade.mlProbability == null ? "—" : formatPct(trade.mlProbability, 1)}
                          </TableCell>
                        </TableRow>
                        {expanded ? (
                          <TableRow className="bg-muted/20">
                            <TableCell colSpan={13}>
                              <div className="grid gap-4 lg:grid-cols-3">
                                <div className="space-y-2">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                    Signal Context
                                  </p>
                                  <div className="space-y-1 text-sm">
                                    <p>Direction: <span className="font-medium">{trade.signalDirection}</span></p>
                                    <p>Strength: <span className="font-medium">{trade.signalStrength == null ? "—" : formatPct(trade.signalStrength, 1)}</span></p>
                                    <p>Outcome: <span className="font-medium">{trade.outcome}</span></p>
                                  </div>
                                </div>

                                <div className="space-y-2">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                    Circuit Breaker
                                  </p>
                                  {trade.circuitBreaker ? (
                                    <div className="space-y-1 text-sm">
                                      <p>Status: <span className="font-medium">{trade.circuitBreaker.status}</span></p>
                                      <p>Trip reason: <span className="font-medium">{trade.circuitBreaker.tripReason ?? "—"}</span></p>
                                      <p>Trip time: <span className="font-medium">{trade.circuitBreaker.tripTime ? formatDateTime(trade.circuitBreaker.tripTime) : "—"}</span></p>
                                    </div>
                                  ) : (
                                    <p className="text-sm text-muted-foreground">No breaker snapshot stored for this trade date.</p>
                                  )}
                                </div>

                                <div className="space-y-2">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                    Shadow Model
                                  </p>
                                  {trade.shadowEvaluation ? (
                                    <div className="space-y-1 text-sm">
                                      <p>Live: <span className="font-medium">{trade.shadowEvaluation.liveModel} ({formatPct(trade.shadowEvaluation.liveProbability, 1)})</span></p>
                                      <p>Heuristic: <span className="font-medium">{formatPct(trade.shadowEvaluation.heuristicProbability, 1)} / {trade.shadowEvaluation.heuristicDecision}</span></p>
                                      <p>Logistic: <span className="font-medium">{trade.shadowEvaluation.logisticProbability == null ? "—" : `${formatPct(trade.shadowEvaluation.logisticProbability, 1)} / ${trade.shadowEvaluation.logisticDecision}`}</span></p>
                                      <p>Agreement: <span className="font-medium">{trade.shadowEvaluation.agreedOnDecision ? "Yes" : "No"}</span></p>
                                    </div>
                                  ) : (
                                    <p className="text-sm text-muted-foreground">No linked shadow evaluation found.</p>
                                  )}
                                </div>
                              </div>

                              <div className="mt-4">
                                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                                  Feature Snapshot
                                </p>
                                {trade.featureSnapshot ? (
                                  <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                                    {Object.entries(trade.featureSnapshot).map(([key, value]) => (
                                      <div key={key} className="rounded-lg border border-border/60 bg-background/60 p-3 text-sm">
                                        <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                                          {key}
                                        </p>
                                        <p className="mt-1 font-mono text-foreground">
                                          {typeof value === "number" ? value.toFixed(4) : String(value)}
                                        </p>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <p className="text-sm text-muted-foreground">No feature snapshot stored for this trade.</p>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  Showing page {tradeLogQuery.data?.page ?? page} of {totalTradePages} · {tradeLogQuery.data?.total ?? 0} total trades
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalTradePages}
                    onClick={() => setPage((current) => Math.min(totalTradePages, current + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}
