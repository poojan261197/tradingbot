"""Freeze high Amihud price impact, and audit replay eligibility and ordering."""
from datetime import date
import hashlib
import json
import math
from pathlib import Path
from statistics import mean
import sys
from urllib.parse import quote

membership, output = map(Path, sys.argv[1:3])
replay_file = Path(sys.argv[3]) if len(sys.argv) > 3 else None
universe_raw = (membership / "universe-bars.json").read_bytes()
universe = json.loads(universe_raw)
plan_hash = hashlib.sha256((membership / "universe-plan.json").read_bytes()).hexdigest()
raw_dir = membership / ("daily-raw-" + plan_hash[:12])
dates, intervals = universe["dates"], universe["intervals"]
indices = {day: i for i, day in enumerate(dates)}
start, cut = indices["2020-01-02"], indices["2026-01-02"]


def week(day):
    stamp = date.fromisoformat(day).isocalendar()
    return stamp.year, stamp.week


def schedule(begin, end):
    return [i for i in range(begin, end - 1) if i == begin or week(dates[i]) != week(dates[i - 1])]


schedule_indices = schedule(start, cut) + schedule(cut, len(dates))
values, raw_hashes = {}, []
for security in intervals:
    content = (raw_dir / (quote(security["id"], safe="!'()*-._~") + ".json")).read_bytes()
    source = json.loads(content)
    if source["planHash"] != plan_hash or source["job"]["id"] != security["id"] or (source["feed"], source["adjustment"]) != ("sip", "raw"):
        raise ValueError("Incompatible raw source " + security["id"])
    marks, seen = {}, set()
    for bar in source["bars"]:
        i = indices.get(bar["t"][:10])
        if i is None:
            continue
        if i in seen:
            raise ValueError("Duplicate raw session " + security["id"])
        seen.add(i)
        if all(math.isfinite(bar[k]) and bar[k] > 0 for k in ("v", "vw", "n")):
            marks[i] = bar["v"] * bar["vw"]
    closes = {i: c for i, _, c in security["bars"]}
    values[security["id"]] = {i: abs(closes[i] / closes[i - 1] - 1) / volume for i, volume in marks.items() if i in closes and i - 1 in closes}
    raw_hashes.append([security["id"], hashlib.sha256(content).hexdigest()])

rows = []
for i in schedule_indices:
    prior = dates[i - 1]
    members = [s for s in intervals if s["start"] <= prior and (not s["end"] or prior < s["end"])]
    scores = []
    for security in members:
        identity = security["id"]
        marks = values[identity]
        if not all(j in marks for j in range(i - 63, i)):
            continue
        scores.append([identity, mean(marks[j] for j in range(i - 63, i))])
    rows.append({"decisionDate": dates[i], "observedDate": prior, "members": len(members), "scores": scores})

checked = 0
if replay_file:
    replay = json.loads(replay_file.read_text(encoding="utf-8"))
    by_date = {row["decisionDate"]: row for row in rows}
    marks = {row["id"]: {bar[0] for bar in row["bars"]} for row in intervals}
    for decision in replay["results"][0]["decisions"]:
        row = by_date[decision["date"]]
        prior = indices[row["observedDate"]]
        eligible = sorted((entry for entry in row["scores"] if prior in marks[entry[0]]), key=lambda entry: (-entry[1], entry[0].casefold()))
        if len(eligible) != decision["eligible"] or [entry[0] for entry in eligible[:20]] != decision["selected"]:
            raise ValueError("Decision mismatch " + decision["date"])
        checked += 1

evidence = {"universeSha256": hashlib.sha256(universe_raw).hexdigest(), "rawPlanSha256": plan_hash,
            "rawFiles": raw_hashes, "rows": rows}
output.write_text(json.dumps(evidence, separators=(",", ":")), encoding="utf-8")
print(json.dumps({"rawIntervals": len(raw_hashes), "decisions": len(rows), "scores": sum(len(r["scores"]) for r in rows),
                  "minCoverage": min(len(r["scores"]) / r["members"] for r in rows),
                  "missingRaw": sum(r["members"] - len(r["scores"]) for r in rows), "checkedDecisions": checked}))
