import "dotenv/config";
import "./file-logger";
import { formatTorontoLogTimestamp } from "@shared/toronto-time";
import express, { type Request, Response, NextFunction } from "express";
import { initStorage, storage } from "./storage";
import { alignCircuitBreakerTenantIfEngineIdle } from "./trading-engine";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { networkInterfaces } from "os";
import { startAllActiveUserEnginesOnBoot } from "./engine-manager";
import { reconcileInterruptedBacktestRunsOnBoot, startBacktestAutomationIfEnabled } from "./backtest/auto-runner";
import { recoverStrategySweepsOnBoot } from "./research/sweep-recovery";
import { startSignalShadowScheduler } from "./ml/signal-shadow-scheduler";
import { startScheduledEngineMaintenance } from "./ops/scheduled-engine-maintenance";
import { startPublicContextScheduler } from "./research/public-context-scheduler";
import { startRaynerForwardObserverScheduler } from "./research/rayner-forward-observer-scheduler";
import { startRaynerPaperSandbox } from "./research/rayner-paper-sandbox";
import { startPaperBenchmarkMonitor } from "./research/alpaca-paper-benchmark";

const app = express();
const httpServer = createServer(app);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  console.log(`${formatTorontoLogTimestamp()} [${source}] ${message}`);
}

function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  for (const iface of Object.values(networkInterfaces())) {
    for (const entry of iface ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

process.on("exit", (code) => {
  log(`[PROCESS] Main process exiting with code ${code}`, "lifecycle");
});

process.on("uncaughtException", (err) => {
  log(`[FATAL] Uncaught exception - process will exit: ${err.message}\n${err.stack ?? ""}`, "lifecycle");
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const message = reason instanceof Error ? `${reason.message}\n${reason.stack ?? ""}` : String(reason);
  log(`[FATAL] Unhandled rejection - process will exit: ${message}`, "lifecycle");
  process.exit(1);
});

process.on("SIGTERM", () => {
  log("[SHUTDOWN] SIGTERM received - graceful shutdown", "lifecycle");
  setImmediate(() => process.exit(0));
});

process.on("SIGINT", () => {
  log("[SHUTDOWN] SIGINT received", "lifecycle");
  setImmediate(() => process.exit(0));
});

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    const code = res.statusCode;
    const success = code >= 200 && code < 400;

    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${code} in ${duration}ms`;
      if (!success && capturedJsonResponse !== undefined) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      log(logLine);
    } else if (!success) {
      let logLine = `[http] ${req.method} ${req.originalUrl || path} ${code} ${duration}ms`;
      if (capturedJsonResponse !== undefined) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      log(logLine);
    }
  });

  next();
});

(async () => {
  await initStorage();
  await alignCircuitBreakerTenantIfEngineIdle();
  await registerRoutes(httpServer, app);

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;

    if (res.headersSent) {
      return next(err);
    }

    if (err.type === "entity.parse.failed" || err instanceof SyntaxError && status === 400) {
      log(`[BAD REQUEST] Invalid JSON body for ${req.method} ${req.originalUrl}`, "express");
      return res.status(400).json({
        error: "Invalid JSON body",
        message: "Request body must be valid JSON. Use quoted property names, for example {\"symbol\":\"AAPL\"}.",
      });
    }

    const message = err.message || "Internal Server Error";
    if (status >= 500) {
      console.error("Internal Server Error:", err);
    } else {
      log(`[BAD REQUEST] ${req.method} ${req.originalUrl} ${status}: ${message}`, "express");
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  // Windows: binding 0.0.0.0 can throw ENOTSUP on some setups; default to loopback.
  // Use HOST=0.0.0.0 when you need LAN access and your OS supports it.
  const host =
    process.env.HOST ??
    (process.platform === "win32" ? "127.0.0.1" : "0.0.0.0");
  httpServer.once("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${host}:${port} is already in use. Stop the other dev server before starting a new one.`);
      process.exit(1);
      return;
    }
    console.error("HTTP server failed to start:", error);
    process.exit(1);
  });
  httpServer.listen(port, host, async () => {
    log(`serving on http://${host}:${port}`);
    if (host === "0.0.0.0" || host === "::") {
      for (const url of getLanUrls(port)) {
        log(`LAN access: ${url}`);
      }
    }
    try {
      await reconcileInterruptedBacktestRunsOnBoot(log);
    } catch (error) {
      log(
        `Backtest run reconciliation failed: ${error instanceof Error ? error.message : String(error)}`,
        "backtest-auto",
      );
    }
    try {
      await recoverStrategySweepsOnBoot(storage, log);
    } catch (error) {
      log(
        `Sweep recovery failed: ${error instanceof Error ? error.message : String(error)}`,
        "research",
      );
    }
    startBacktestAutomationIfEnabled(log);
    try {
      startSignalShadowScheduler(storage, log);
    } catch (error) {
      log(
        `Signal shadow scheduler failed to start: ${error instanceof Error ? error.message : String(error)}`,
        "research",
      );
    }
    try {
      startPublicContextScheduler(storage, log);
    } catch (error) {
      log(`Public context scheduler failed to start: ${error instanceof Error ? error.message : String(error)}`, "research");
    }
    try {
      startRaynerForwardObserverScheduler(storage, log);
      startRaynerPaperSandbox(storage, log);
      startPaperBenchmarkMonitor(storage, log);
    } catch (error) {
      log(`Rayner forward observer scheduler failed to start: ${error instanceof Error ? error.message : String(error)}`, "research");
    }
    try {
      startScheduledEngineMaintenance(storage, log);
    } catch (error) {
      log(
        `Scheduled engine maintenance failed to start: ${error instanceof Error ? error.message : String(error)}`,
        "ops",
      );
    }
    if (process.env.TRADEBOT_SKIP_ENGINE_BOOT === "1") {
      log("[ENGINE MANAGER] Engine boot skipped by TRADEBOT_SKIP_ENGINE_BOOT=1", "lifecycle");
      return;
    }
    try {
      await startAllActiveUserEnginesOnBoot();
    } catch (error) {
      console.error("Trading engine failed to start after HTTP listen:", error);
    }
  });
})();
