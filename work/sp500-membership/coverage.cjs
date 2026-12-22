const Database = require("better-sqlite3");
const db = new Database("data/trading-agent.db", { readonly: true, fileMustExist: true });
db.pragma("query_only=ON");
const evidence = {
  research: db.prepare(`select symbol,source,count(*) n,min(timestamp) first,max(timestamp) last
    from research_market_bars where user_id=1 and asset_type='stock' and timeframe='1Day'
    group by symbol,source`).all(),
  historical: db.prepare(`select symbol,count(*) n,min(timestamp) first,max(timestamp) last
    from historical_bar_cache where user_id=1 and asset_type='stock' and timeframe='1Day'
    group by symbol`).all(),
};
db.close();
console.log(JSON.stringify(evidence));
