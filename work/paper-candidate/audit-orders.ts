import "dotenv/config";
import { initStorage } from "../../server/storage";
import { getOrders,getPositions } from "../../server/alpaca-client";
void (async()=>{
  await initStorage();
  const [orders,positions]=await Promise.all([getOrders("all",100,1),getPositions(1)]);
  const relevant=orders.filter(o=>["SPY","AGG"].includes(o.symbol)).map(o=>({symbol:o.symbol,side:o.side,status:o.status,
    clientOrderId:o.client_order_id,brokerId:o.id,createdAt:o.created_at,filledAt:o.filled_at,qty:o.filled_qty,price:o.filled_avg_price}));
  console.log(JSON.stringify({orders:relevant,positions:positions.filter(p=>["SPY","AGG"].includes(p.symbol)).map(p=>({symbol:p.symbol,qty:p.qty}))},null,2));
})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
