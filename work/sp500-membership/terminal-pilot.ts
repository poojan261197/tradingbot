import "dotenv/config";
import { writeFileSync } from "node:fs";
import { initStorage } from "../../server/storage";
import { getAlpacaCredentialsForUserOrThrow } from "../../server/alpaca-client";

const output = process.argv[2];
if (!output) throw new Error("Supply evidence output path");
await initStorage();
const { key, secret } = await getAlpacaCredentialsForUserOrThrow(1);
const headers = { "APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret };
async function request(label: string, path: string, params: Record<string, string>) {
  const url = new URL(path, "https://data.alpaca.markets");
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  return { label, params, status: response.status, data: response.ok ? await response.json() : null };
}

const results = [];
for (const symbol of ["SIVB", "SIVBQ", "SBNY"]) {
  results.push(await request(symbol + "-wide-actions", "/v1/corporate-actions", {
    symbols: symbol, start: "2023-03-01", end: "2026-12-21", limit: "1000",
  }));
}
for (const feed of ["sip", "otc"]) {
  results.push(await request("bank-post-halt-" + feed, "/v2/stocks/bars", {
    symbols: "SIVB,SIVBQ,SBNY", timeframe: "1Day", start: "2023-03-10", end: "2023-04-10",
    feed, adjustment: "raw", asof: "-", limit: "1000",
  }));
}
results.push(await request("AMD-merger-mark", "/v2/stocks/bars", {
  symbols: "AMD", timeframe: "1Day", start: "2022-02-14", end: "2022-02-15", feed: "sip", adjustment: "raw", asof: "-",
}));
results.push(await request("FB-META-raw-symbol-boundary", "/v2/stocks/bars", {
  symbols: "FB,META", timeframe: "1Day", start: "2022-06-07", end: "2022-06-11", feed: "sip", adjustment: "raw", asof: "-",
}));
writeFileSync(output, JSON.stringify({ results }, null, 2));
console.log(JSON.stringify(results.map(({ label, status, data }) => ({
  label, status, bars: Object.fromEntries(Object.entries(data?.bars ?? {}).map(([symbol, bars]) => [symbol, Array.isArray(bars) ? bars.length : null])),
  actionCounts: Object.fromEntries(Object.entries(data?.corporate_actions ?? {}).map(([type, actions]) => [type, Array.isArray(actions) ? actions.length : null])),
  morePages: Boolean(data?.next_page_token),
})), null, 2));
