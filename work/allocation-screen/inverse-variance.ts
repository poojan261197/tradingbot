import type { HistoricalBar } from "../../server/backtest/types";

/** Weight at a new monthly open, based exclusively on the prior 21 close-to-close log returns. */
export function inverseVarianceWeight(bars: HistoricalBar[], entry: number): number {
  if (entry < 22) throw new Error("Insufficient completed daily history");
  const returns = bars.slice(entry - 21, entry).map((bar, i) => Math.log(bar.c / bars[entry - 22 + i].c));
  const mean = returns.reduce((a,b)=>a+b,0)/returns.length;
  const variance = 252 * returns.reduce((a,b)=>a+(b-mean)**2,0)/(returns.length-1);
  if (!Number.isFinite(variance)) throw new Error("Invalid variance input");
  return variance > 0 ? Math.min(1,.01/variance) : 1;
}
