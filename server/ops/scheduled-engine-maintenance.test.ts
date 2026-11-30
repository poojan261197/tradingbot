import { describe, expect, it, vi } from "vitest";
import type { IStorage } from "../storage-types";

vi.mock("../engine-manager", () => ({
  restartUserEngine: vi.fn(async () => undefined),
}));

import { restartUserEngine } from "../engine-manager";
import {
  checkSignalHealthAfterRestart,
  readScheduledEngineMaintenanceConfigFromEnv,
  runScheduledEngineMaintenanceNow,
} from "./scheduled-engine-maintenance";

function fakeStore(overrides: Partial<IStorage>): IStorage {
  return overrides as IStorage;
}

describe("scheduled engine maintenance", () => {
  it("defaults to twice-daily Toronto maintenance times while disabled unless opted in", () => {
    const config = readScheduledEngineMaintenanceConfigFromEnv({} as NodeJS.ProcessEnv);

    expect(config.enabled).toBe(false);
    expect(config.times).toEqual(["09:20", "17:00"]);
    expect(config.timezone).toBe("America/Toronto");
    expect(config.retryOnHealthFail).toBe(true);
  });

  it("validates post-restart stock and crypto signal health", async () => {
    const config = readScheduledEngineMaintenanceConfigFromEnv({
      OPS_ENGINE_MAINTENANCE_ENABLED: "true",
      OPS_ENGINE_MAINTENANCE_MIN_STOCK_SIGNALS: "1",
      OPS_ENGINE_MAINTENANCE_MIN_CRYPTO_SIGNALS: "1",
    } as NodeJS.ProcessEnv);
    const store = fakeStore({
      getSignalAssetCountsSince: vi.fn(async () => [
        { assetType: "stock", count: 5, lastSignalAt: "2026-05-26T13:40:00.000Z" },
        { assetType: "crypto", count: 3, lastSignalAt: "2026-05-26T13:40:00.000Z" },
      ]),
    });

    const report = await checkSignalHealthAfterRestart(
      store,
      config,
      "2026-05-26T13:38:00.000Z",
      1,
    );

    expect(report.status).toBe("pass");
    expect(report.reasons).toEqual([]);
  });

  it("fails health when stock signals do not resume", async () => {
    const config = readScheduledEngineMaintenanceConfigFromEnv({
      OPS_ENGINE_MAINTENANCE_ENABLED: "true",
      OPS_ENGINE_MAINTENANCE_MIN_STOCK_SIGNALS: "1",
      OPS_ENGINE_MAINTENANCE_MIN_CRYPTO_SIGNALS: "1",
    } as NodeJS.ProcessEnv);
    const store = fakeStore({
      getSignalAssetCountsSince: vi.fn(async () => [
        { assetType: "crypto", count: 3, lastSignalAt: "2026-05-26T13:40:00.000Z" },
      ]),
    });

    const report = await checkSignalHealthAfterRestart(
      store,
      config,
      "2026-05-26T13:38:00.000Z",
      1,
    );

    expect(report.status).toBe("fail");
    expect(report.reasons).toContain("stock signals 0 < 1");
  });

  it("restarts active engine workers without placing orders", async () => {
    vi.mocked(restartUserEngine).mockClear();
    const config = readScheduledEngineMaintenanceConfigFromEnv({
      OPS_ENGINE_MAINTENANCE_ENABLED: "true",
      OPS_ENGINE_MAINTENANCE_RETRY_ON_HEALTH_FAIL: "false",
    } as NodeJS.ProcessEnv);
    config.postRestartCheckDelayMs = 0;
    const store = fakeStore({
      getActiveUsers: vi.fn(async () => [{ id: 1, username: "poojan", password: "", isActive: 1 } as never]),
      getSignalAssetCountsSince: vi.fn(async () => [
        { assetType: "stock", count: 2, lastSignalAt: "2026-05-26T13:40:00.000Z" },
        { assetType: "crypto", count: 2, lastSignalAt: "2026-05-26T13:40:00.000Z" },
      ]),
    });

    const report = await runScheduledEngineMaintenanceNow(store, "test", () => undefined, config);

    expect(restartUserEngine).toHaveBeenCalledWith(1);
    expect(report.status).toBe("completed");
    expect(report.healthCheck?.status).toBe("pass");
  }, 20_000);
});
