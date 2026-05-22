export interface ExpectedReplaySignal {
  signalId: string;
  symbol: string;
  strategy: string;
  expectedEntryTime: string;
  expectedEntryPrice: number;
  expectedQuantity: number;
  expectedNetPnL?: number | null;
}

export interface PaperExecutionObservation {
  signalId: string;
  symbol: string;
  orderStatus: "filled" | "rejected" | "missed" | "partial" | "canceled";
  actualFillTime?: string | null;
  actualFillPrice?: number | null;
  actualQuantity?: number | null;
  actualNetPnL?: number | null;
  rejectionReason?: string | null;
  reconciliationDivergence?: string | null;
  liveDataGap?: string | null;
}

export interface PaperValidationRow {
  signalId: string;
  symbol: string;
  strategy: string;
  expectedEntryPrice: number;
  actualFillPrice: number | null;
  slippagePct: number | null;
  orderStatus: PaperExecutionObservation["orderStatus"] | "missing_observation";
  missedSignal: boolean;
  rejectedOrder: boolean;
  reconciliationDivergence: string | null;
  liveDataGap: string | null;
  performanceDriftPct: number | null;
}

export interface PaperValidationReport {
  generatedAt: string;
  rows: PaperValidationRow[];
  summary: {
    totalExpectedSignals: number;
    filledOrders: number;
    rejectedOrders: number;
    missedSignals: number;
    avgSlippagePct: number | null;
    paperVsResearchPerformanceDriftPct: number | null;
    reconciliationDivergences: number;
    liveDataGaps: number;
  };
  decision: string;
}

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function average(values: Array<number | null>): number | null {
  const filtered = values.filter((value): value is number => Number.isFinite(value));
  if (filtered.length === 0) return null;
  return round(filtered.reduce((sum, value) => sum + value, 0) / filtered.length, 4);
}

export function buildPaperValidationReport(params: {
  expected: ExpectedReplaySignal[];
  observed: PaperExecutionObservation[];
  generatedAt?: string;
  maxAllowedDriftPct?: number;
}): PaperValidationReport {
  const bySignal = new Map(params.observed.map((observation) => [observation.signalId, observation]));
  const rows: PaperValidationRow[] = params.expected.map((expected) => {
    const observed = bySignal.get(expected.signalId);
    const actualFillPrice = observed?.actualFillPrice ?? null;
    const slippagePct =
      actualFillPrice != null && expected.expectedEntryPrice > 0
        ? round((actualFillPrice - expected.expectedEntryPrice) / expected.expectedEntryPrice, 4)
        : null;
    const performanceDriftPct =
      expected.expectedNetPnL != null &&
      expected.expectedNetPnL !== 0 &&
      observed?.actualNetPnL != null
        ? round((observed.actualNetPnL - expected.expectedNetPnL) / Math.abs(expected.expectedNetPnL), 4)
        : null;
    return {
      signalId: expected.signalId,
      symbol: expected.symbol,
      strategy: expected.strategy,
      expectedEntryPrice: expected.expectedEntryPrice,
      actualFillPrice,
      slippagePct,
      orderStatus: observed?.orderStatus ?? "missing_observation",
      missedSignal: !observed || observed.orderStatus === "missed",
      rejectedOrder: observed?.orderStatus === "rejected",
      reconciliationDivergence: observed?.reconciliationDivergence ?? null,
      liveDataGap: observed?.liveDataGap ?? null,
      performanceDriftPct,
    };
  });

  const expectedPnl = params.expected.reduce((sum, signal) => sum + (signal.expectedNetPnL ?? 0), 0);
  const actualPnl = params.observed.reduce((sum, observation) => sum + (observation.actualNetPnL ?? 0), 0);
  const paperVsResearchPerformanceDriftPct =
    expectedPnl !== 0 ? round((actualPnl - expectedPnl) / Math.abs(expectedPnl), 4) : null;
  const summary = {
    totalExpectedSignals: params.expected.length,
    filledOrders: rows.filter((row) => row.orderStatus === "filled" || row.orderStatus === "partial").length,
    rejectedOrders: rows.filter((row) => row.rejectedOrder).length,
    missedSignals: rows.filter((row) => row.missedSignal).length,
    avgSlippagePct: average(rows.map((row) => row.slippagePct)),
    paperVsResearchPerformanceDriftPct,
    reconciliationDivergences: rows.filter((row) => row.reconciliationDivergence != null).length,
    liveDataGaps: rows.filter((row) => row.liveDataGap != null).length,
  };
  const maxAllowedDriftPct = params.maxAllowedDriftPct ?? 0.35;
  const blockers: string[] = [];
  if (summary.rejectedOrders > 0) blockers.push(`${summary.rejectedOrders} rejected paper order(s)`);
  if (summary.missedSignals > 0) blockers.push(`${summary.missedSignals} missed signal(s)`);
  if (summary.reconciliationDivergences > 0) blockers.push(`${summary.reconciliationDivergences} reconciliation divergence(s)`);
  if (summary.liveDataGaps > 0) blockers.push(`${summary.liveDataGaps} live data gap(s)`);
  if (
    summary.paperVsResearchPerformanceDriftPct != null &&
    Math.abs(summary.paperVsResearchPerformanceDriftPct) > maxAllowedDriftPct
  ) {
    blockers.push(`paper-vs-research drift ${summary.paperVsResearchPerformanceDriftPct} exceeds ${maxAllowedDriftPct}`);
  }

  return {
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    rows,
    summary,
    decision:
      blockers.length > 0
        ? `Do not promote because ${blockers.join("; ")}.`
        : "Paper execution validation passed; strategy remains eligible for the next promotion review.",
  };
}
