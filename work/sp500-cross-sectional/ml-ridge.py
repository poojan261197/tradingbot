"""Frozen, walk-forward cross-sectional price-only ridge learner."""
import hashlib
import json
from datetime import date
from pathlib import Path
import sys

import numpy as np

source, output = map(Path, sys.argv[1:3])
raw = source.read_bytes()
universe = json.loads(raw)
dates = universe["dates"]
first = dates.index("2020-01-02")
start = dates.index("2022-01-03")
cut = dates.index("2026-01-02")
stocks = sorted(universe["intervals"], key=lambda row: row["id"])
closes = np.full((len(stocks), len(dates)), np.nan)
opens = closes.copy()
for i, stock in enumerate(stocks):
    for index, opening, closing in stock["bars"]:
        closes[i, index], opens[i, index] = closing, opening

def week(day):
    return date.fromisoformat(day).isocalendar()[:2]

starts = [i for i in range(first, len(dates) - 1)
          if i in (first, start, cut) or week(dates[i]) != week(dates[i - 1])]
rows = []
for k, opening in enumerate(starts):
    prior = opening - 1
    nxt = starts[k + 1] if k + 1 < len(starts) else len(dates) - 1
    active = np.array([s["start"] <= dates[prior] and (not s["end"] or dates[prior] < s["end"]) for s in stocks])
    history = closes[:, prior - 126:prior + 1]
    eligible = np.flatnonzero(active & np.all(np.isfinite(history), axis=1))
    if len(eligible) < 20:
        raise ValueError("Too few eligible names")
    levels = history[eligible]
    returns = levels[:, 1:] / levels[:, :-1] - 1
    features = np.column_stack((levels[:, -1] / levels[:, -6] - 1,
                                levels[:, -1] / levels[:, -22] - 1,
                                levels[:, -1] / levels[:, -64] - 1,
                                levels[:, -22] / levels[:, 0] - 1,
                                np.std(returns[:, -20:], axis=1), np.std(returns[:, -63:], axis=1)))
    ranks = np.empty_like(features)
    for col in range(features.shape[1]):
        order = np.argsort(features[:, col], kind="stable")
        ranks[order, col] = np.linspace(-1, 1, len(order))
    # Establish the eventual label without using it for this week's predictions.
    has_exit = np.array([not stocks[i]["end"] or dates[nxt] < stocks[i]["end"] for i in eligible])
    valid = has_exit & np.isfinite(opens[eligible, opening]) & np.isfinite(opens[eligible, nxt])
    y = opens[eligible[valid], nxt] / opens[eligible[valid], opening] - 1
    x = ranks[valid]
    if not len(y):
        raise ValueError("No verified labels")
    y = y - y.mean()
    rows.append({"index": opening, "exit": nxt, "eligible": eligible, "active": int(active.sum()), "x": ranks,
                 "xx": x.T @ x / len(y), "xy": x.T @ y / len(y), "valid": len(y), "missing": int((~valid).sum())})

decisions = []
for row in rows:
    if row["index"] < start:
        continue
    training = [t for t in rows if t["exit"] < row["index"]][-104:]
    if len(training) != 104:
        raise ValueError("Insufficient strictly prior training weeks")
    xx = sum(t["xx"] for t in training) / 104
    xy = sum(t["xy"] for t in training) / 104
    coef = np.linalg.solve(xx + .1 * np.eye(xx.shape[0]), xy)
    forecast = row["x"] @ coef
    idx = np.argsort(-forecast, kind="stable")
    pool = [stocks[i]["id"] for i in row["eligible"]]
    decisions.append({"index": row["index"], "selected": [pool[i] for i in idx[:20]], "pool": pool,
                      "activeCount": row["active"], "trainingFirst": dates[training[0]["index"]],
                      "trainingLastExit": dates[training[-1]["exit"]],
                      "trainingValid": sum(t["valid"] for t in training), "trainingMissing": sum(t["missing"] for t in training),
                      "coefficients": coef.tolist()})
result = {"universeSha256": hashlib.sha256(raw).hexdigest(), "start": start, "cut": cut, "decisions": decisions,
          "featureNames": ["return5", "return21", "return63", "momentum126_to21", "vol20", "vol63"],
          "labelledWeeks": len(rows), "validLabels": sum(row["valid"] for row in rows),
          "missingLabels": sum(row["missing"] for row in rows)}
output.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
print(json.dumps({**{k:v for k,v in result.items() if k != "decisions"}, "decisions": len(decisions),
                  "first": dates[decisions[0]["index"]], "last": dates[decisions[-1]["index"]]}))
