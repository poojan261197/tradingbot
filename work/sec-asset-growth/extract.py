"""Rank original year-over-year asset growth using only earlier accepted filings."""
import bisect
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
import hashlib
from itertools import groupby
import json
import math
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

root, cohort, dest = map(Path, sys.argv[1:4])
dest.mkdir(parents=True, exist_ok=True)
raw = (cohort / 'filing-events.json').read_bytes()
manifest = json.loads(raw)
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
assert manifest['universeHash'] == universe['coverage']['snapshot_hash']
assert len(manifest['panel']) == 48
calendar = universe['dates']
ny = ZoneInfo('America/New_York')


def active(member, day):
    return member['start'] <= day and (not member['end'] or day < member['end'])


verified, reasons, observations, seen = {}, Counter(), [], set()
for issuer in manifest['results']:
    member = issuer['member']
    identity = issuer['identity']
    if not identity:
        reasons['unverified issuer'] += 1
        continue
    security = member['id']
    verified[security] = member
    data = (cohort / f"{identity['cik']}-facts.json").read_bytes()
    assert hashlib.sha256(data).hexdigest() == identity['factsSha256']
    fact_rows = json.loads(data)['facts']['us-gaap'].get('Assets', {}).get('units', {}).get('USD', [])
    by_accession = defaultdict(list)
    for fact in fact_rows:
        by_accession[fact['accn']].append(fact)
    prior_assets = defaultdict(list)
    for filing in sorted(issuer['filings'], key=lambda f: f['accepted']):
        assert filing['accession'] not in seen
        seen.add(filing['accession'])
        accepted = datetime.fromisoformat(filing['accepted'].replace('Z', '+00:00'))
        if accepted.tzinfo is None:
            raise ValueError('Missing acceptance timezone')
        day = accepted.astimezone(ny).date().isoformat()
        if not active(member, day):
            reasons['outside membership at acceptance'] += 1
            continue
        values = {Decimal(str(f['val'])) for f in by_accession[filing['accession']]
                  if f['form'] == '10-Q' and f['filed'] == filing['filed']
                  and f['end'] == filing['report'] and not f.get('start')}
        if len(values) != 1 or not all(v.is_finite() and v > 0 for v in values):
            reasons['missing or ambiguous positive assets'] += 1
            continue
        assets = next(iter(values))
        report = date.fromisoformat(filing['report'])
        earlier = {period: [p for p in records if p[0] < accepted]
                   for period, records in prior_assets.items() if 350 <= (report - period).days <= 380}
        earlier = {period: records for period, records in earlier.items() if records}
        if len(earlier) == 1:
            period, records = next(iter(earlier.items()))
            previous = max(records, key=lambda p: p[0])
            observations.append({'accepted': accepted, 'id': security, 'filing': filing,
                                 'assets': assets, 'priorAssets': previous[1], 'priorAccession': previous[2],
                                 'priorReport': period.isoformat(), 'growth': assets / previous[1] - 1})
        else:
            reasons['missing or ambiguous prior-year original report'] += 1
        prior_assets[report].append((accepted, assets, filing['accession']))

latest, events, detail = {}, [], []
for accepted, group in groupby(sorted(observations, key=lambda r: r['accepted']), key=lambda r: r['accepted']):
    rows = list(group)
    day = accepted.astimezone(ny).date().isoformat()
    i = bisect.bisect_right(calendar, day)
    for row in rows:
        security = row['id']
        peers = [p for s, p in latest.items() if s != security and active(verified[s], day)
                 and accepted - p['accepted'] <= timedelta(days=150)]
        if len(peers) < 12:
            reasons['fewer than 12 peers'] += 1
            continue
        if i >= len(calendar) or not active(verified[security], calendar[i]):
            reasons['outside membership at next open'] += 1
            continue
        cutoff = sorted(p['growth'] for p in peers)[math.ceil(.25 * len(peers)) - 1]
        event = {'id': security, 'i': i, 'accession': row['filing']['accession'],
                 'accepted': row['filing']['accepted'], 'decisionDate': day,
                 'current': float(row['growth']), 'prior': float(cutoff),
                 'signal': row['growth'] < cutoff, 'peerCount': len(peers)}
        events.append(event)
        detail.append({**event, 'assets': str(row['assets']), 'report': row['filing']['report'],
                       'priorAssets': str(row['priorAssets']), 'priorAccession': row['priorAccession'],
                       'priorReport': row['priorReport'],
                       'peers': [{'id': p['id'], 'accession': p['filing']['accession'],
                                  'growth': str(p['growth'])} for p in peers]})
    for row in rows:
        latest[row['id']] = row

summary = {'manifestSha256': hashlib.sha256(raw).hexdigest(), 'requestedIssuers': len(manifest['panel']),
           'verifiedIssuers': len(verified), 'filings': len(seen), 'assetGrowthObservations': len(observations),
           'eligibleEvents': len(events), 'positiveEvents': sum(e['signal'] for e in events),
           'exclusions': dict(reasons), 'originalInlineFactsValidated': False}
(dest / 'asset-growth-audit.json').write_text(json.dumps({'summary': summary, 'events': detail}, separators=(',', ':')))
result = {'strategy': 'original_quarterly_asset_growth_rank', 'holdSessions': 60,
          'universeHash': manifest['universeHash'], 'panel': list(verified.values()), 'audit': summary,
          'events': sorted(events, key=lambda e: (e['i'], e['id'], e['accession']))}
encoded = json.dumps(result, separators=(',', ':'), allow_nan=False).encode()
(dest / 'asset-growth-events.json').write_bytes(encoded)
print(json.dumps({**summary, 'eventSha256': hashlib.sha256(encoded).hexdigest()}))
