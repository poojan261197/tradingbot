import "dotenv/config";
import { writeFileSync } from "node:fs";
import { initStorage } from "../../server/storage";
import { getAlpacaCredentialsForUserOrThrow } from "../../server/alpaca-client";

const output = process.argv[2];
if (!output) throw new Error("Supply evidence output path");
await initStorage();
const { key, secret } = await getAlpacaCredentialsForUserOrThrow(1);
const headers = { "APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret };
const samples = [
  ["XLNX", "2022-02-15"], ["CERN", "2022-06-08"], ["TWTR", "2022-11-01"],
  ["FB", "2022-06-09"], ["SIVB", "2023-03-15"], ["SBNY", "2023-03-15"],
];
const day = (date: string, offset: number) => new Date(Date.parse(date + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
async function request(path: string, params: URLSearchParams) {
  const response = await fetch("https://data.alpaca.markets" + path + "?" + params, { headers, signal: AbortSignal.timeout(15_000) });
  return { status: response.status, data: response.ok ? await response.json() : null };
}
const results = [];
for (const [symbol, removed] of samples) {
  const start = day(removed, -21), end = day(removed, 3);
  const bars = await request("/v2/stocks/bars", new URLSearchParams({
    symbols: symbol, timeframe: "1Day", start, end, feed: "sip", adjustment: "raw", asof: day(removed, -1),
  }));
  const actions = await request("/v1/corporate-actions", new URLSearchParams({ symbols: symbol, start, end, limit: "100" }));
  results.push({ symbol, removed, queriedAsOf: day(removed, -1), barsStatus: bars.status, bars: bars.data,
    actionStatus: actions.status, actions: actions.data });
}
const evidence = { samples: results };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(results.map(r => ({
  symbol: r.symbol, barsStatus: r.barsStatus, barCount: Object.values(r.bars?.bars ?? {}).flat().length,
  actionStatus: r.actionStatus, actionTypes: Object.keys(r.actions?.corporate_actions ?? {}),
  actionsCount: Object.values(r.actions?.corporate_actions ?? {}).flat().length,
})), null, 2));
