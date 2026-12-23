import "dotenv/config";
import { writeFileSync } from "node:fs";
import { getStockBarsRange } from "../../server/alpaca-client";
import { initStorage } from "../../server/storage";
import { fetchYahooAdjustedDailyBars } from "../../server/data/yahoo-market-bars";

const [output, provider = "sip"] = process.argv.slice(2);
if (!output) throw Error("Supply XRT snapshot output path");
if (!["sip", "yahoo"].includes(provider)) throw Error("Unknown provider");
if (provider === "sip") await initStorage();
const bars = provider === "yahoo" ? await fetchYahooAdjustedDailyBars({ symbol: "XRT", start: "2007-05-01", end: "2026-11-30" }) : (await getStockBarsRange(["XRT"], "1Day", "2007-05-01T00:00:00Z",
  "2026-11-30T23:59:59Z", 1, { feed: "sip", adjustment: "all" })).get("XRT") ?? [];
if (!bars.length) throw Error("No XRT bars");
writeFileSync(output, JSON.stringify({ fetchedAt: new Date().toISOString(), symbol: "XRT", provider, adjustment: "all", bars }));
console.log(JSON.stringify({ bars: bars.length, first: bars[0].t, last: bars.at(-1)?.t }));
