import type { ResearchEventRow } from "@shared/schema";

export interface LeakageViolation {
  category: string;
  subjectKey: string;
  decisionTime: string;
  availableAt: string;
  reason: string;
}

export interface ModelLabelWindow {
  featureTime: string;
  labelStart: string;
  labelEnd: string;
}

export function findEventLookaheadViolations(
  events: Array<Pick<ResearchEventRow, "category" | "subjectKey" | "eventTime" | "availableAt">>,
  decisionTime: string,
): LeakageViolation[] {
  return events
    .filter((event) => event.eventTime > decisionTime || event.availableAt > decisionTime)
    .map((event) => ({
      category: event.category,
      subjectKey: event.subjectKey,
      decisionTime,
      availableAt: event.availableAt,
      reason:
        event.eventTime > decisionTime
          ? `${event.category} event occurred after the decision timestamp.`
          : `${event.category} event was not available at the decision timestamp.`,
    }));
}

export function filterEventsAsOf<T extends Pick<ResearchEventRow, "eventTime" | "availableAt">>(
  events: T[],
  decisionTime: string,
): T[] {
  return events.filter((event) => event.eventTime <= decisionTime && event.availableAt <= decisionTime);
}

export function assertNoEventLookahead(
  events: Array<Pick<ResearchEventRow, "category" | "subjectKey" | "eventTime" | "availableAt">>,
  decisionTime: string,
): void {
  const violations = findEventLookaheadViolations(events, decisionTime);
  if (violations.length === 0) return;
  const first = violations[0]!;
  throw new Error(
    `Lookahead leakage: ${first.reason} subject=${first.subjectKey} decision=${first.decisionTime} available=${first.availableAt}`,
  );
}

export function validateModelLabelWindow(window: ModelLabelWindow): { ok: boolean; reason: string } {
  if (window.featureTime >= window.labelStart) {
    return {
      ok: false,
      reason: "Model label window must start after the feature timestamp.",
    };
  }
  if (window.labelStart >= window.labelEnd) {
    return {
      ok: false,
      reason: "Model label window must end after the label start timestamp.",
    };
  }
  return {
    ok: true,
    reason: "Model training label window is strictly after feature generation.",
  };
}

export function assertChronologicalSplit(params: {
  trainStart: string;
  trainEnd: string;
  testStart: string;
  testEnd: string;
}): void {
  if (params.trainStart > params.trainEnd) {
    throw new Error("Invalid walk-forward split: trainStart is after trainEnd.");
  }
  if (params.testStart > params.testEnd) {
    throw new Error("Invalid walk-forward split: testStart is after testEnd.");
  }
  if (params.trainEnd >= params.testStart) {
    throw new Error("Invalid walk-forward split: train window overlaps or touches test window.");
  }
}
