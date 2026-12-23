import { readFileSync, writeFileSync } from "node:fs";
import type { HistoricalBar } from "../../server/backtest/types";

const [sipFile, yahooFile, evidenceFile, output] = process.argv.slice(2);
if (!output) throw Error("Supply SIP, Yahoo and replay evidence paths, plus output");
function byDate(path: string) {
  const bars = JSON.parse(readFileSync(path, "utf8")).bars as HistoricalBar[];
  return new Map(bars.map(bar => [bar.t.slice(0, 10), bar.c]));
}
const sip = byDate(sipFile), yahoo = byDate(yahooFile);
const evidence = JSON.parse(readFileSync(evidenceFile, "utf8")) as {
  signals: { latestDate: string; previousDate: string; marketRatio: number }[];
};
const overlapping = evidence.signals.filter(s => sip.has(s.latestDate) && sip.has(s.previousDate));
const ratios = overlapping.map(s => ({
  sip: sip.get(s.latestDate)! / sip.get(s.previousDate)!,
  yahoo: yahoo.get(s.latestDate)! / yahoo.get(s.previousDate)!,
  market: s.marketRatio,
}));
const summary = {
  commonSessions: [...sip.keys()].filter(date => yahoo.has(date)).length,
  eligibleSignals: ratios.length,
  signDisagreements: ratios.filter(r => (r.sip > r.market) !== (r.yahoo > r.market)).length,
  maxDifference: Math.max(...ratios.map(r => Math.abs(r.sip - r.yahoo))),
};
writeFileSync(output, JSON.stringify(summary));
console.log(JSON.stringify(summary));
