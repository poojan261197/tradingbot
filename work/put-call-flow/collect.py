"""Collect dated Cboe C1 single-stock option ratios without backfilling missing values."""
import csv
import gzip
import hashlib
import io
import json
import re
import sys
import time
from datetime import date, datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

old_path, recent_path, target, output = map(Path, sys.argv[1:])
old = json.loads(old_path.read_bytes())["sessions"]
new = json.loads(recent_path.read_bytes())["sessions"]
dates = [d for d in old if d >= "2007-05-01"] + [r["date"] for r in new if r["date"] > old[-1]]
assert dates[-1] == "2026-11-30"
target.mkdir(parents=True, exist_ok=True)
archive = target / "equitypc.csv"
archive_url = "https://cdn.cboe.com/resources/options/volume_and_call_put_ratios/equitypc.csv"
daily_url = "https://www.cboe.com/markets/us/options/market-statistics/daily?mkt=cone&dt="
headers = {"User-Agent": "Mozilla/5.0 TradeBot historical research"}


def fetch(url):
    with urlopen(Request(url, headers=headers), timeout=25) as response:
        return response.read()


if not archive.exists():
    archive.write_bytes(fetch(archive_url))
original = archive.read_bytes()
legacy = {}
for row in csv.reader(io.StringIO(original.decode("utf-8-sig"))):
    try:
        day = datetime.strptime(row[0], "%m/%d/%Y").date().isoformat()
    except (ValueError, IndexError):
        continue
    if day in legacy:
        raise ValueError("Duplicate legacy date " + day)
    legacy[day] = (int(row[1]), int(row[2]), int(row[3]), float(row[4]))


def check(call, put, total, ratio):
    if call <= 0 or put < 0 or total != call + put or abs(put / call - ratio) > .00500000001:
        raise ValueError("Invalid put/call counts or rounded ratio")


def parse_daily(raw, day):
    html = raw.decode("utf-8")
    payload = html.replace(r'\"', '"')
    if re.findall(r'"selectedDate":"([^"]+)"', payload) != [day]:
        raise ValueError("Daily page date mismatch")
    match = re.search(r'"EQUITY OPTIONS":\[\{"name":"VOLUME","call":(\d+),"put":(\d+),"total":(\d+)\}', payload)
    ratio = re.search(r'"name":"EQUITY PUT/CALL RATIO","value":"([0-9.]+)"', payload)
    displayed = re.search(r'EQUITY PUT/CALL RATIO</td><td[^>]*>([0-9.]+)</td>', html)
    if not match or not ratio or not displayed or float(ratio[1]) != float(displayed[1]):
        raise ValueError("Daily source layout or display mismatch")
    row = (*map(int, match.groups()), float(ratio[1]))
    check(*row)
    return row


def schedule():
    for i, day in enumerate(dates):
        if day >= "2012-07-02" and (day in ("2012-07-02", "2013-01-02", "2026-01-02")
             or date.fromisoformat(day).isocalendar()[:2] != date.fromisoformat(dates[i-1]).isocalendar()[:2]):
            yield day, dates[i-1]


obs, failures, downloaded = [], [], 0
blocked = False
for decision, day in schedule():
    try:
        if day <= "2019-10-04":
            row = legacy[day]
            check(*row)
            digest = hashlib.sha256(original).hexdigest()
            origin = "legacy"
        else:
            filename = target / (day + ".html.gz")
            if filename.exists():
                raw = gzip.decompress(filename.read_bytes())
            else:
                if blocked:
                    raise ValueError("Source access rate-limited")
                try:
                    raw = fetch(daily_url + day)
                except HTTPError as error:
                    if error.code in (403, 429):
                        blocked = True
                    raise
                parse_daily(raw, day)
                filename.write_bytes(gzip.compress(raw, mtime=0))
                downloaded += 1
                if downloaded % 25 == 0:
                    print("Downloaded", downloaded, "last", day, flush=True)
                time.sleep(.5)
            row = parse_daily(raw, day)
            digest = hashlib.sha256(raw).hexdigest()
            origin = "daily"
        call, put, total, ratio = row
        obs.append({"decisionDate": decision, "observedDate": day, "call": call, "put": put,
                    "total": total, "ratio": ratio, "sha256": digest, "origin": origin})
    except (KeyError, ValueError, HTTPError, OSError) as error:
        failures.append({"decisionDate": decision, "observedDate": day, "reason": str(error)})

evidence = {"expected": len(obs) + len(failures), "observations": obs, "failures": failures,
            "archiveSha256": hashlib.sha256(original).hexdigest()}
output.write_text(json.dumps(evidence, separators=(",", ":")), encoding="utf-8")
print(json.dumps({"expected": evidence["expected"], "observations": len(obs),
                  "legacy": sum(r["origin"] == "legacy" for r in obs), "daily": sum(r["origin"] == "daily" for r in obs),
                  "failures": len(failures), "firstFailures": failures[:3], "rateLimited": blocked, "downloaded": downloaded}))
