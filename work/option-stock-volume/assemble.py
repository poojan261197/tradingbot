"""Archive Cboe monthly options volume and construct immutable weekly O/S ranks."""
import csv
from datetime import date
import hashlib
import json
import math
from pathlib import Path
import sys
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


membership, target = map(Path, sys.argv[1:3])
output = Path(sys.argv[3])
replay_file = Path(sys.argv[4]) if len(sys.argv) > 4 else None
universe_raw = (membership / "universe-bars.json").read_bytes()
universe = json.loads(universe_raw)
plan_raw = (membership / "universe-plan.json").read_bytes()
plan_hash = hashlib.sha256(plan_raw).hexdigest()
raw_dir = membership / ("daily-raw-" + plan_hash[:12])
dates = universe["dates"]
intervals = universe["intervals"]
start, cut = dates.index("2020-01-02"), dates.index("2026-01-02")
def week(day):
    stamp = date.fromisoformat(day).isocalendar()
    return stamp.year, stamp.week


def schedule(begin, end):
    return [i for i in range(begin, end - 1) if i == begin or week(dates[i]) != week(dates[i - 1])]


indices = schedule(start, cut) + schedule(cut, len(dates))
needed = {dates[j] for i in indices for j in range(i - 5, i)}
periods = sorted({d[:7] if d < "2020-01-01" else d[:4] for d in needed})
symbols = {row["ticker"] for row in intervals}
venues = {"CBOE", "C2", "BATS", "EDGX"}
volumes, files = {}, []
target.mkdir(parents=True, exist_ok=True)
for period in periods:
    year = period[:4]
    archived = target / (period + ".csv")
    if not archived.exists():
        probe = target / ("probe-" + ("year-" if len(period) == 4 else "") + period + ".csv")
        if probe.exists():
            archived.write_bytes(probe.read_bytes())
        else:
            params = [("reportType", "volume"), ("year", year),
                      ("volumeType", "sum"), ("volumeAggType", "daily")]
            if len(period) == 7:
                params.append(("month", str(int(period[5:]))))
            params += [("exchanges", name) for name in sorted(venues)]
            url = "https://www.cboe.com/us/options/market_statistics/historical_data/download/all_symbols/?" + urlencode(params)
            with urlopen(Request(url, headers={"User-Agent": "TradeBot historical research"}), timeout=90) as response:
                if "text/csv" not in response.headers.get("Content-Type", ""):
                    raise ValueError("Unexpected Cboe content type " + period)
                content = response.read()
            temporary = archived.with_suffix(".tmp")
            temporary.write_bytes(content)
            temporary.replace(archived)
    raw = archived.read_bytes()
    seen, observations, session_venues = set(), {}, {}
    count = 0
    with archived.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != ["Trade Date", "Options Class", "Underlying", "Product Type", "Exchange", "Volume"]:
            raise ValueError("Unexpected Cboe layout " + period)
        for row in reader:
            day = date.fromisoformat(row["Trade Date"].replace("/", "-")).isoformat()
            venue, symbol = row["Exchange"], row["Underlying"]
            contracts = int(row["Volume"])
            if not day.startswith(period) or venue not in venues or contracts < 0:
                raise ValueError("Invalid Cboe row " + str(row))
            count += 1
            if day > dates[-1] or row["Product Type"] != "S":
                continue
            session_venues.setdefault(day, set()).add(venue)
            if day not in needed or symbol not in symbols or row["Options Class"] != symbol:
                continue
            key = day, symbol, venue
            if key in seen:
                raise ValueError("Duplicate exact class/underlying/venue " + str(key))
            seen.add(key)
            observations[day, symbol] = observations.get((day, symbol), 0) + contracts
    expected = {d for d in dates if d.startswith(period)}
    if set(session_venues) != expected or any(value != venues for value in session_venues.values()):
        raise ValueError("Incomplete option archive " + period + ": " + str(expected ^ set(session_venues)))
    volumes.update(observations)
    files.append({"period": period, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw), "rows": count})
    print(json.dumps({"period": period, "rows": count}), flush=True)

shares, raw_hashes = {}, []
for security in intervals:
    path = raw_dir / (quote(security["id"], safe="!'()*-._~") + ".json")
    content = path.read_bytes()
    snapshot = json.loads(content)
    if snapshot["planHash"] != plan_hash or snapshot["job"]["id"] != security["id"] or (snapshot["feed"], snapshot["adjustment"]) != ("sip", "raw"):
        raise ValueError("Incompatible SIP raw data " + security["id"])
    raw_hashes.append([security["id"], hashlib.sha256(content).hexdigest()])
    values, seen = {}, set()
    for bar in snapshot["bars"]:
        day = bar["t"][:10]
        if day not in needed:
            continue
        if day in seen:
            raise ValueError("Duplicate SIP date " + security["id"] + " " + day)
        seen.add(day)
        if all(math.isfinite(bar[k]) and bar[k] > 0 for k in ("v", "n", "o", "c")):
            values[day] = bar["v"]
    shares[security["id"]] = values

rows = []
for i in indices:
    prior = dates[i - 1]
    lookback = dates[i - 5:i]
    members = [s for s in intervals if s["start"] <= prior and (not s["end"] or prior < s["end"])]
    scores, missing_raw, missing_options = [], 0, 0
    for security in members:
        identity, symbol = security["id"], security["ticker"]
        raw_shares = shares[identity]
        if not all(d in raw_shares for d in lookback):
            missing_raw += 1
            continue
        contracts = sum(volumes.get((d, symbol), 0) for d in lookback)
        if not contracts:
            missing_options += 1
            continue
        scores.append([identity, contracts * 100 / sum(raw_shares[d] for d in lookback)])
    rows.append({"decisionDate": dates[i], "observedDate": prior, "members": len(members), "scores": scores,
                 "missingRaw": missing_raw, "missingOptions": missing_options})

checked = 0
if replay_file:
    replay = json.loads(replay_file.read_text(encoding="utf-8"))
    by_date = {row["decisionDate"]: row for row in rows}
    marks = {row["id"]: {bar[0] for bar in row["bars"]} for row in intervals}
    for decision in replay["results"][0]["decisions"]:
        row = by_date[decision["date"]]
        prior = dates.index(row["observedDate"])
        eligible = sorted((entry for entry in row["scores"] if prior in marks[entry[0]]), key=lambda x: (x[1], x[0].casefold()))
        if len(eligible) != decision["eligible"] or [entry[0] for entry in eligible[:20]] != decision["selected"]:
            raise ValueError("Replay decision mismatch " + decision["date"])
        checked += 1

evidence = {"universeSha256": hashlib.sha256(universe_raw).hexdigest(), "rawPlanSha256": plan_hash,
            "files": files, "rawFiles": raw_hashes, "rows": rows}
output.write_text(json.dumps(evidence, separators=(",", ":")), encoding="utf-8")
print(json.dumps({"periods": len(files), "bytes": sum(f["bytes"] for f in files), "rawIntervals": len(raw_hashes),
                  "decisions": len(rows), "scores": sum(len(r["scores"]) for r in rows),
                  "minCoverage": min(len(r["scores"]) / r["members"] for r in rows),
                  "missingRaw": sum(r["missingRaw"] for r in rows), "missingOptions": sum(r["missingOptions"] for r in rows),
                  "checkedDecisions": checked}))
