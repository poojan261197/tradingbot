import { describe, expect, it } from "vitest";
import {
  assertChronologicalSplit,
  assertNoEventLookahead,
  filterEventsAsOf,
  findEventLookaheadViolations,
  validateModelLabelWindow,
} from "./leakage-guards";

const decisionTime = "2026-02-03T15:00:00.000Z";

describe("research leakage guards", () => {
  it("blocks news sentiment that was published after the decision timestamp", () => {
    const violations = findEventLookaheadViolations(
      [
        {
          category: "news_sentiment",
          subjectKey: "AAPL",
          eventTime: "2026-02-03T15:01:00.000Z",
          availableAt: "2026-02-03T15:01:30.000Z",
        },
      ],
      decisionTime,
    );
    expect(violations[0]!.reason).toContain("after the decision timestamp");
    expect(() => assertNoEventLookahead([violations[0] as never], decisionTime)).toThrow(/Lookahead leakage/);
  });

  it("blocks earnings/calendar and macro snapshots until their availability timestamp", () => {
    const events = [
      {
        category: "earnings",
        subjectKey: "MSFT",
        eventTime: "2026-02-03T13:00:00.000Z",
        availableAt: "2026-02-03T21:05:00.000Z",
      },
      {
        category: "macro_regime",
        subjectKey: "US",
        eventTime: "2026-02-03T14:00:00.000Z",
        availableAt: "2026-02-03T14:00:05.000Z",
      },
    ];

    const usable = filterEventsAsOf(events as never, decisionTime);
    expect(usable.map((event) => event.category)).toEqual(["macro_regime"]);
    expect(findEventLookaheadViolations(events as never, decisionTime)).toHaveLength(1);
  });

  it("requires model training labels to start strictly after feature generation", () => {
    expect(
      validateModelLabelWindow({
        featureTime: "2026-02-03T15:00:00.000Z",
        labelStart: "2026-02-03T15:05:00.000Z",
        labelEnd: "2026-02-03T15:30:00.000Z",
      }).ok,
    ).toBe(true);
    expect(
      validateModelLabelWindow({
        featureTime: "2026-02-03T15:00:00.000Z",
        labelStart: "2026-02-03T15:00:00.000Z",
        labelEnd: "2026-02-03T15:30:00.000Z",
      }).reason,
    ).toContain("after the feature timestamp");
  });

  it("rejects overlapping walk-forward split boundaries", () => {
    expect(() =>
      assertChronologicalSplit({
        trainStart: "2026-01-01",
        trainEnd: "2026-02-01",
        testStart: "2026-02-02",
        testEnd: "2026-02-15",
      }),
    ).not.toThrow();
    expect(() =>
      assertChronologicalSplit({
        trainStart: "2026-01-01",
        trainEnd: "2026-02-02",
        testStart: "2026-02-02",
        testEnd: "2026-02-15",
      }),
    ).toThrow(/overlaps/);
  });
});
