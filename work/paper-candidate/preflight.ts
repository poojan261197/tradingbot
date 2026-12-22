import "dotenv/config";
import { initStorage,storage } from "../../server/storage";
import { getAccount,getPositions,getOrders,getMarketClock } from "../../server/alpaca-client";

void (async()=>{
  await initStorage();
  const user=await storage.getUserById(1);
  if(!user?.alpacaPaper)throw new Error("User is not configured for Alpaca paper");
  const [account,positions,orders,clock]=await Promise.all([getAccount(1),getPositions(1),getOrders("open",100,1),getMarketClock(1)]);
  console.log(JSON.stringify({paperConfigured:user.alpacaPaper,account:{status:account.status,cash:account.cash,equity:account.equity,
    tradingBlocked:account.trading_blocked,patternDayTrader:account.pattern_day_trader},positions:positions.map(p=>({symbol:p.symbol,qty:p.qty})),
    openOrders:orders.map(o=>({symbol:o.symbol,side:o.side,status:o.status})),clock:{isOpen:clock.is_open,nextOpen:clock.next_open}},null,2));
})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
