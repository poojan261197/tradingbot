"""Audit raw SIP mark availability for all completed nonlocked SEC replay trades."""
import collections
import hashlib
import json
import math
from pathlib import Path
import sys
from urllib.parse import quote

root = Path(sys.argv[1])
replay_paths = list(map(Path, sys.argv[2:]))
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
dates = universe['dates']
plan_hash = universe['coverage']['plan_hash']
raw_dir = root / 'sp500-membership' / ('daily-raw-' + plan_hash[:12])
marks, gaps, hashes = {}, [], {}
for file in sorted(raw_dir.glob('*.json')):
    if file.name == 'last-run.json':
        continue
    raw = file.read_bytes()
    snapshot = json.loads(raw)
    assert snapshot['planHash'] == plan_hash and snapshot['feed'] == 'sip' and snapshot['adjustment'] == 'raw'
    job = snapshot['job']
    security = job['id']
    assert file.name == quote(security, safe="!'()*-._~") + '.json'
    hashes[security] = hashlib.sha256(raw).hexdigest()
    grouped = collections.defaultdict(list)
    for bar in snapshot['bars']:
        grouped[bar['t'][:10]].append(bar)
    valid = {}
    for day in job['membership_dates']:
        rows = grouped.get(day, [])
        if len(rows) != 1:
            gaps.append({'id': security, 'date': day, 'reason': 'missing or duplicate raw bar'})
            continue
        bar = rows[0]
        o, h, l, c = [bar[k] for k in ('o', 'h', 'l', 'c')]
        if not all(math.isfinite(v) and v > 0 for v in (o, h, l, c, bar.get('n', 0), bar.get('v', 0))) or l > min(o,c) or h < max(o,c) or h < l:
            gaps.append({'id': security, 'date': day, 'reason': 'invalid or nontraded raw bar'})
            continue
        valid[day] = o
    marks[security] = valid

results = []
for path in replay_paths:
    raw = path.read_bytes()
    replay = json.loads(raw)
    checked, missing, locked = 0, [], []
    for part in ('historical', 'holdout'):
        for trade in replay[part]['trades']:
            security = trade['id']
            if trade['locked']:
                locked.append({'id': security, 'date': dates[trade['exit']], 'part': part})
            for side in ('entry', 'exit'):
                if side == 'exit' and trade['locked']:
                    continue
                day = dates[trade[side]]
                checked += 1
                if day not in marks.get(security, {}):
                    missing.append({'id': security, 'date': day, 'part': part, 'side': side})
    results.append({'strategy': replay['strategy'], 'replaySha256': hashlib.sha256(raw).hexdigest(),
                    'marksChecked': checked, 'missing': missing, 'locked': locked})
print(json.dumps({'rawSnapshots': len(marks), 'gaps': gaps, 'results': results}, separators=(',', ':')))
