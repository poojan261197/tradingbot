"""Build point-in-time filing rank diagnostics from original accessions."""
import bisect
from collections import Counter
from datetime import date, datetime, timedelta
from decimal import Decimal
import hashlib
import json
import math
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

root, cohort = map(Path, sys.argv[1:3])
if len(sys.argv) not in (3, 5) or (len(sys.argv) == 5 and sys.argv[3] != "repurchase"):
    raise ValueError("Provide root, cohort and optionally repurchase plus its destination")
repurchase = len(sys.argv) == 5
dest = Path(sys.argv[4]) if repurchase else cohort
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


def claims(facts, filing, tag):
    return [row for row in facts.get(tag, {}).get('units', {}).get('USD', [])
            if row['accn'] == filing['accession'] and row['form'] == '10-Q'
            and row['filed'] == filing['filed'] and row['end'] == filing['report']]


def duration(begin, end):
    return (date.fromisoformat(end) - date.fromisoformat(begin)).days


def value(facts, filing):
    flow_tag = 'PaymentsForRepurchaseOfCommonStock' if repurchase else 'GrossProfit'
    lower, upper = (70, 290) if repurchase else (75, 100)
    flows = {(row['start'], Decimal(str(row['val'])))
             for row in claims(facts, filing, flow_tag) if row.get('start')
             and lower <= duration(row['start'], row['end']) <= upper}
    if repurchase and flows:
        earliest = min(begin for begin, _ in flows)
        flows = {(begin, amount) for begin, amount in flows if begin == earliest}
    assets = {Decimal(str(row['val'])) for row in claims(facts, filing, 'Assets') if not row.get('start')}
    if len(flows) != 1 or len(assets) != 1:
        return None
    begin, amount = next(iter(flows))
    asset = next(iter(assets))
    if not amount.is_finite() or not asset.is_finite() or asset <= 0 or (repurchase and amount < 0):
        return None
    return begin, amount, asset


def intensity(filing, begin, amount, assets):
    ratio = amount / assets
    return ratio * 365 / duration(begin, filing['report']) if repurchase else ratio


observations, verified, reasons, seen = [], {}, Counter(), set()
for issuer in manifest['results']:
    member = issuer['member']
    identity = issuer['identity']
    if not identity:
        reasons['unverified issuer'] += 1
        continue
    verified[member['id']] = member
    document = (cohort / f"{identity['cik']}-facts.json").read_bytes()
    assert hashlib.sha256(document).hexdigest() == identity['factsSha256']
    facts = json.loads(document)['facts']['us-gaap']
    for filing in issuer['filings']:
        assert filing['accession'] not in seen
        seen.add(filing['accession'])
        accepted = datetime.fromisoformat(filing['accepted'].replace('Z', '+00:00'))
        if accepted.tzinfo is None:
            raise ValueError('Missing acceptance timezone')
        day = accepted.astimezone(ny).date().isoformat()
        if not active(member, day):
            reasons['outside membership at acceptance'] += 1
            continue
        values = value(facts, filing)
        if values is None:
            reasons['missing or ambiguous repurchase or assets' if repurchase else 'missing or ambiguous gross profit or assets'] += 1
            continue
        begin, amount, assets = values
        observations.append((accepted, member['id'], filing, begin, amount, assets))

# At simultaneous acceptances, evaluate the entire group before updating the peer cache.
from itertools import groupby
latest, events, detail = {}, [], []
for accepted, group in groupby(sorted(observations, key=lambda row: row[0]), key=lambda row: row[0]):
    rows = list(group)
    day = accepted.astimezone(ny).date().isoformat()
    i = bisect.bisect_right(calendar, day)
    for _, security, filing, begin, amount, assets in rows:
        peers = [(s, p) for s, p in latest.items() if s != security
                 and active(verified[s], day) and accepted - p[0] <= timedelta(days=150)]
        if len(peers) < 12:
            reasons['fewer than 12 peers'] += 1
            continue
        if i >= len(calendar) or not active(verified[security], calendar[i]):
            reasons['outside membership at next open'] += 1
            continue
        cutoff = sorted(p[1] for _, p in peers)[math.ceil(.75 * len(peers)) - 1]
        ratio = intensity(filing, begin, amount, assets)
        event = {'id': security, 'i': i, 'accession': filing['accession'], 'accepted': filing['accepted'],
                 'decisionDate': day, 'current': float(ratio), 'prior': float(cutoff),
                 'signal': ratio > cutoff, 'peerCount': len(peers)}
        events.append(event)
        detail.append({**event, 'report': filing['report'], ('periodStart' if repurchase else 'quarterStart'): begin,
                       ('repurchaseCash' if repurchase else 'grossProfit'): str(amount), 'assets': str(assets),
                       'peers': [{'id': s, 'accession': p[2], 'ratio': str(p[1])} for s, p in peers]})
    for _, security, filing, begin, amount, assets in rows:
        latest[security] = (accepted, intensity(filing, begin, amount, assets), filing['accession'])

summary = {'manifestSha256': hashlib.sha256(raw).hexdigest(), 'requestedIssuers': len(manifest['panel']),
           'verifiedIssuers': len(verified), 'filings': len(seen), ('repurchaseObservations' if repurchase else 'grossProfitabilityObservations'): len(observations),
           'eligibleEvents': len(events), 'positiveEvents': sum(e['signal'] for e in events),
           'exclusions': dict(reasons), 'originalInlineFactsValidated': False}
(dest / ('repurchase-audit.json' if repurchase else 'profitability-audit.json')).write_text(json.dumps({'summary': summary, 'events': detail}, separators=(',', ':')))
result = {'strategy': 'original_common_stock_repurchase_intensity' if repurchase else 'original_quarterly_gross_profitability_rank', 'holdSessions': 60,
          'universeHash': manifest['universeHash'], 'panel': list(verified.values()), 'audit': summary,
          'events': sorted(events, key=lambda e: (e['i'], e['id'], e['accession']))}
encoded = json.dumps(result, separators=(',', ':'), allow_nan=False).encode()
(dest / ('repurchase-events.json' if repurchase else 'profitability-events.json')).write_bytes(encoded)
print(json.dumps({**summary, 'eventSha256': hashlib.sha256(encoded).hexdigest()}))
