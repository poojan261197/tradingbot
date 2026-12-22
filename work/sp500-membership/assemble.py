"""Validate downloaded SIP bars and build a compact, identity-scoped snapshot."""
import hashlib
import csv
import json
import math
from pathlib import Path
import sys
from urllib.parse import quote

root = Path(sys.argv[1])
plan_raw = (root / "universe-plan.json").read_bytes()
plan = json.loads(plan_raw)
plan_hash = hashlib.sha256(plan_raw).hexdigest()
source = root / ("daily-adjusted-" + plan_hash[:12])
index = {d: i for i, d in enumerate(plan["dates"])}
intervals, missing_jobs, missing_details = [], [], []
totals = {"membership_expected": 0, "membership_valid": 0, "zero_trade": 0,
          "invalid_ohlc": 0, "outside_calendar": 0, "duplicates": 0, "bars_valid": 0}
fingerprint = hashlib.sha256(plan_raw)
with (root / "sp500_changes.csv").open(encoding="utf-8-sig", newline="") as stream:
    removals = {(row["ticker"], row["date"]): row["reason"] for row in csv.DictReader(stream) if row["action"] == "remove"}

for job in plan["jobs"]:
    file = source / (quote(job["id"], safe="!'()*-._~") + ".json")
    totals["membership_expected"] += len(job["membership_dates"])
    if not file.is_file():
        missing_jobs.append(job["id"])
        continue
    raw = file.read_bytes()
    snapshot = json.loads(raw)
    if snapshot["planHash"] != plan_hash or snapshot["job"]["id"] != job["id"] or (
            snapshot["feed"], snapshot["adjustment"]) != ("sip", "all"):
        raise ValueError(f"Incompatible cache: {job['id']}")
    fingerprint.update(hashlib.sha256(raw).digest())
    observed = {}
    duplicate_dates, seen = set(), set()
    for bar in snapshot["bars"]:
        day = bar["t"][:10]
        if day not in index or not job["query_start"] <= day <= job["query_end"]:
            totals["outside_calendar"] += 1
            continue
        if day in seen:
            duplicate_dates.add(day)
            totals["duplicates"] += 1
            continue
        seen.add(day)
        price = [bar[k] for k in ["o", "h", "l", "c"]]
        if not all(isinstance(x, (int, float)) and math.isfinite(x) and x > 0 for x in price) or (
                bar["h"] < max(bar["o"], bar["c"], bar["l"]) or bar["l"] > min(bar["o"], bar["c"], bar["h"])):
            totals["invalid_ohlc"] += 1
            continue
        if not (math.isfinite(bar.get("v", 0)) and math.isfinite(bar.get("n", 0)) and bar["v"] > 0 and bar["n"] > 0):
            totals["zero_trade"] += 1
            continue
        observed[day] = [index[day], bar["o"], bar["c"]]
    for day in duplicate_dates:
        observed.pop(day, None)
    missing = set(job["membership_dates"]) - set(observed)
    totals["membership_valid"] += len(job["membership_dates"]) - len(missing)
    totals["bars_valid"] += len(observed)
    if missing:
        missing_details.append({"id": job["id"], "count": len(missing), "first": min(missing), "last": max(missing)})
    intervals.append({"id": job["id"], "ticker": job["ticker"], "company": job["company"],
                      "start": job["start_date"], "end": job["end_date"],
                      "removal_reason": removals.get((job["ticker"], job["end_date"]), ""),
                      "bars": sorted(observed.values())})

coverage = {"plan_hash": plan_hash, "source_commit": plan["source_commit"],
            "snapshot_hash": fingerprint.hexdigest(), "intervals_expected": len(plan["jobs"]),
            "intervals_cached": len(intervals), "missing_jobs": missing_jobs,
            "missing_membership_details": missing_details, **totals,
            "membership_coverage": totals["membership_valid"] / totals["membership_expected"]}
snapshot = {"coverage": coverage, "dates": plan["dates"], "intervals": intervals}
(root / "universe-bars.json").write_text(json.dumps(snapshot, separators=(",", ":")), encoding="utf-8")
(root / "coverage-daily.json").write_text(json.dumps(coverage, indent=2), encoding="utf-8")
print(json.dumps({k: v for k, v in coverage.items() if k != "missing_membership_details"}, indent=2))
print(f"Partial intervals: {len(missing_details)}")
