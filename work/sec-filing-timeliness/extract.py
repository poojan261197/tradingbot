"""Create point-in-time original quarterly filing lag acceleration events."""
import bisect
from collections import Counter, defaultdict
from datetime import date, datetime
import hashlib
import json
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

root, cohort, dest = map(Path, sys.argv[1:4])
dest.mkdir(parents=True, exist_ok=True)
raw = (cohort / 'filing-events.json').read_bytes()
manifest = json.loads(raw)
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
assert manifest['universeHash'] == universe['coverage']['snapshot_hash'] and len(manifest['panel']) == 48
calendar = universe['dates']
ny = ZoneInfo('America/New_York')


def active(member, day):
    return member['start'] <= day and (not member['end'] or day < member['end'])


verified, seen, events, reasons = [], set(), [], Counter()
for issuer in manifest['results']:
    member = issuer['member']
    if not issuer['identity']:
        reasons['unverified issuer'] += 1
        continue
    verified.append(member)
    history = defaultdict(list)
    filings = sorted(issuer['filings'], key=lambda f: f['accepted'])
    for filing in filings:
        assert filing['accession'] not in seen and filing['form'] == '10-Q'
        seen.add(filing['accession'])
        accepted = datetime.fromisoformat(filing['accepted'].replace('Z', '+00:00'))
        if accepted.tzinfo is None:
            raise ValueError('Missing acceptance timezone')
        day = accepted.astimezone(ny).date().isoformat()
        report = date.fromisoformat(filing['report'])
        if day <= filing['report'] or not active(member, day):
            reasons['invalid report/acceptance or outside membership'] += 1
            continue
        i = bisect.bisect_right(calendar, day)
        lag = i - bisect.bisect_right(calendar, filing['report'])
        earlier = {period: [p for p in records if p[0] < accepted]
                   for period, records in history.items() if 350 <= (report - period).days <= 380}
        earlier = {period: records for period, records in earlier.items() if records}
        if len(earlier) != 1:
            reasons['missing or ambiguous prior-year original report'] += 1
        elif i >= len(calendar) or not active(member, calendar[i]):
            reasons['outside membership at next open'] += 1
        else:
            period, records = next(iter(earlier.items()))
            previous = max(records, key=lambda row: row[0])
            events.append({'id': member['id'], 'i': i, 'accession': filing['accession'], 'accepted': filing['accepted'],
                           'decisionDate': day, 'current': lag, 'prior': previous[1], 'signal': lag < previous[1],
                           'report': filing['report'], 'priorReport': period.isoformat(), 'priorAccession': previous[2],
                           'priorAccepted': previous[0].isoformat()})
        history[report].append((accepted, lag, filing['accession']))

summary = {'manifestSha256': hashlib.sha256(raw).hexdigest(), 'requestedIssuers': len(manifest['panel']),
           'verifiedIssuers': len(verified), 'filings': len(seen), 'eligibleEvents': len(events),
           'positiveEvents': sum(e['signal'] for e in events), 'exclusions': dict(reasons),
           'originalAcceptanceHeadersValidated': False}
result = {'strategy': 'original_quarterly_filing_acceleration', 'holdSessions': 20,
          'universeHash': manifest['universeHash'], 'panel': verified, 'audit': summary,
          'events': sorted(events, key=lambda e: (e['i'], e['id'], e['accession']))}
encoded = json.dumps(result, separators=(',', ':'), allow_nan=False).encode()
(dest / 'timeliness-events.json').write_bytes(encoded)
print(json.dumps({**summary, 'eventSha256': hashlib.sha256(encoded).hexdigest()}))
