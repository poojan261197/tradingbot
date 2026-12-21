// Stream this script into node on the laptop. The database is opened read-only.
const Database = require("better-sqlite3");
const db = new Database("data/trading-agent.db", { readonly: true, fileMustExist: true });
db.pragma("query_only=ON");
const args = process.argv.slice(2);
const symbols = ["SPY","QQQ","IWM","EFA","IEF","GLD","VNQ"];
if (args[0] === "opening") {
  const selected = args[1];
  if (!symbols.includes(selected)) throw new Error("Unsupported symbol");
  const rows = db.prepare(`select timestamp,open,high,low,close,volume
    from research_market_bars where symbol=? and source='alpaca' and timeframe='5Min'
    and timestamp >= '2021-12-01' and timestamp < '2026-01-01' order by timestamp`).all(selected);
  const format = new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",
    day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const days = new Map();
  for (const row of rows) {
    const parts = Object.fromEntries(format.formatToParts(new Date(row.timestamp)).map(p=>[p.type,p.value]));
    const day = `${parts.year}-${parts.month}-${parts.day}`;
    const minute = +parts.hour*60 + +parts.minute;
    if(minute<570||minute>=960)continue;
    let cells=days.get(day);
    if(!cells){cells=new Map();days.set(day,cells);}
    if(cells.has(minute))throw new Error("Duplicate regular-session bar "+day+" "+minute);
    cells.set(minute,row);
  }
  const result=Array.from(days,([date,cells])=>{
    const valid = row=>row&&[row.open,row.high,row.low,row.close,row.volume].every(x=>Number.isFinite(x)&&x>0)
      && row.high>=Math.max(row.open,row.close)&&row.low<=Math.min(row.open,row.close);
    const expected=Array.from({length:78},(_,i)=>570+i*5);
    const complete=expected.every(i=>valid(cells.get(i)));
    return {date,complete,count:cells.size,marketOpen:cells.get(570)?.open??null,
      entry:cells.get(575)?.open??null,exit:cells.get(600)?.open??null,
      close:cells.get(955)?.close??null};
  });
  process.stdout.write(JSON.stringify(result));
} else if (args[0] === "bars") {
  const selected = args[1];
  if (!symbols.includes(selected)) throw new Error("Unsupported symbol");
  const rows = db.prepare(`select symbol,timestamp,open,high,low,close,volume,source,timeframe,quality_flags_json
    from research_market_bars where symbol=? and source='yahoo' and timeframe='1Day'
    order by timestamp`).all(selected);
  process.stdout.write(JSON.stringify(rows));
} else if (args[0] === "intraday") {
  const selected = args[1];
  if (!symbols.includes(selected)) throw new Error("Unsupported symbol");
  const rows = db.prepare(`select symbol,timestamp,open,high,low,close,volume
    from research_market_bars where symbol=? and source='alpaca' and timeframe='5Min'
    order by timestamp`).all(selected);
  process.stdout.write(JSON.stringify(rows));
} else {
  const counts = db.prepare(`select symbol,source,timeframe,count(*) n,min(timestamp) first,max(timestamp) last
    from research_market_bars where symbol in (${symbols.map(()=>"?").join(",")})
    group by symbol,source,timeframe order by symbol,source,timeframe`).all(...symbols);
  const trades = db.prepare(`select strategy,count(*) n,round(sum(pnl),2) pnl,
    round(sum(case when pnl>0 then pnl else 0 end)/nullif(-sum(case when pnl<0 then pnl else 0 end),0),3) pf
    from trades where status='closed' group by strategy`).all();
  process.stdout.write(JSON.stringify({counts,trades}));
}
db.close();
