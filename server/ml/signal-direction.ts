import type { Signal } from "@shared/schema";

export type EffectiveSignalDirection = "bullish" | "bearish" | "neutral";

export function getEffectiveSignalDirection(
  signal: Pick<Signal, "direction" | "rawDirection" | "strategy" | "reason">,
): EffectiveSignalDirection {
  if (signal.direction === "bullish" || signal.direction === "bearish") {
    return signal.direction;
  }

  if (signal.strategy !== "options") return "neutral";

  if (signal.rawDirection === "bullish" || signal.rawDirection === "bearish") {
    return signal.rawDirection;
  }

  const reason = signal.reason.toLowerCase();
  if (reason.includes("buy call") || reason.includes("sell put")) return "bullish";
  if (reason.includes("buy put") || reason.includes("sell call")) return "bearish";
  return "neutral";
}

export function isEffectivelyActionableSignal(
  signal: Pick<Signal, "direction" | "rawDirection" | "strategy" | "reason">,
): boolean {
  return getEffectiveSignalDirection(signal) !== "neutral";
}
