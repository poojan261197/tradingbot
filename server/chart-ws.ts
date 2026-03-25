import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import * as alpacaMarketStream from "./alpaca-market-stream";
import type { StreamTick } from "./alpaca-market-stream";
import { CHART_PAGE_SYMBOLS } from "@shared/chart-symbols";

export const CHART_WS_PATH = "/api/ws/charts";

function midFromTick(t: StreamTick): number | undefined {
  if (t.price != null && t.price > 0) return t.price;
  if (t.bid != null && t.ask != null && t.bid > 0 && t.ask > 0) return (t.bid + t.ask) / 2;
  return undefined;
}

/**
 * Browser WebSocket → throttled Alpaca stream ticks for chart symbols (server holds Alpaca WS).
 */
export function attachChartWebSocket(httpServer: Server): void {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();

  wss.on("connection", (ws) => {
    clients.add(ws);
    ws.send(
      JSON.stringify({
        type: "ready",
        symbols: [...CHART_PAGE_SYMBOLS],
        path: CHART_WS_PATH,
      }),
    );
    ws.on("close", () => clients.delete(ws));
    ws.on("error", () => clients.delete(ws));
  });

  httpServer.on("upgrade", (request, socket, head) => {
    const host = request.headers.host ?? "localhost";
    const pathname = new URL(request.url ?? "", `http://${host}`).pathname;
    if (pathname !== CHART_WS_PATH) return;
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  setInterval(() => {
    if (clients.size === 0) return;
    const ticks = alpacaMarketStream.getStockTicks();
    const payload: Record<string, { price: number; ts: number }> = {};
    for (const sym of CHART_PAGE_SYMBOLS) {
      const t = ticks[sym];
      if (!t) continue;
      const p = midFromTick(t);
      if (p != null && p > 0) payload[sym] = { price: p, ts: t.ts };
    }
    const msg = JSON.stringify({ type: "ticks", ticks: payload });
    for (const ws of Array.from(clients)) {
      if (ws.readyState === WebSocket.OPEN) ws.send(msg);
    }
  }, 400);
}
