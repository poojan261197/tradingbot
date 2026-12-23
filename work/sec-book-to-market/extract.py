"""Rank original quarterly valuation inputs using identity-scoped raw closes."""
import bisect
from collections import Counter
from datetime import date, datetime, timedelta
from decimal import Decimal
import hashlib
from itertools import groupby
import json
import math
from pathlib import Path
import sys
from urllib.parse import quote
from zoneinfo import ZoneInfo

root, cohort, dest = map(Path, sys.argv[1:4])
if len(sys.argv) not in (4, 5) or (len(sys.argv) == 5 and sys.argv[4] != "cash_flow"):
    raise ValueError("Provide root, cohort, destination and optionally cash_flow")
cash_flow = len(sys.argv) == 5
dest.mkdir(parents=True, exist_ok=True)
raw = (cohort / 'filing-events.json').read_bytes()
manifest = json.loads(raw)
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
assert manifest['universeHash'] == universe['coverage']['snapshot_hash'] and len(manifest['panel']) == 48
plan_hash = universe['coverage']['plan_hash']
raw_dir = root / 'sp500-membership' / ('daily-raw-' + plan_hash[:12])
calendar = universe['dates']
calendar_set = set(calendar)
ny = ZoneInfo('America/New_York')


def active(member, day):
    return member['start'] <= day and (not member['end'] or day < member['end'])


def valid_raw(snapshot):
    marks, seen, duplicates = {}, set(), set()
    for bar in snapshot['bars']:
        day = bar['t'][:10]
        if day in seen:
            duplicates.add(day)
            continue
        seen.add(day)
        if day not in calendar_set or not snapshot['job']['query_start'] <= day <= snapshot['job']['query_end']:
            continue
        prices = [bar[k] for k in ('o', 'h', 'l', 'c')]
        if not all(math.isfinite(p) and p > 0 for p in prices):
            continue
        if bar['l'] > min(bar['o'], bar['c']) or bar['h'] < max(bar['o'], bar['c']) or bar['h'] < bar['l']:
            continue
        if not math.isfinite(bar.get('n', 0)) or not math.isfinite(bar.get('v', 0)) or bar['n'] <= 0 or bar['v'] <= 0:
            continue
        marks[day] = Decimal(str(bar['c']))
    for day in duplicates:
        marks.pop(day, None)
    return marks


def matching(rows, filing, instant=True):
    return [r for r in rows if r['accn'] == filing['accession'] and r['form'] == '10-Q'
            and r['filed'] == filing['filed'] and (not r.get('start') if instant else bool(r.get('start')))]


verified, reasons, seen, observations, raw_audit = {}, Counter(), set(), [], []
for issuer in manifest['results']:
    member, identity = issuer['member'], issuer['identity']
    if not identity:
        reasons['unverified issuer'] += 1
        continue
    security = member['id']
    verified[security] = member
    price_file = raw_dir / (quote(security, safe="!'()*-._~") + '.json')
    if not price_file.is_file():
        reasons['missing raw snapshot issuer'] += 1
        continue
    price_raw = price_file.read_bytes()
    snapshot = json.loads(price_raw)
    assert snapshot['planHash'] == plan_hash and snapshot['job']['id'] == security
    assert snapshot['adjustment'] == 'raw' and snapshot['feed'] == 'sip'
    assert snapshot['job']['ticker'] == member['ticker']
    marks = valid_raw(snapshot)
    expected = snapshot['job']['membership_dates']
    raw_audit.append({'id': security, 'sha256': hashlib.sha256(price_raw).hexdigest(),
                      'expected': len(expected), 'valid': sum(day in marks for day in expected)})
    if any(len(set(check['symbols'])) != 1 for check in identity['checks']):
        reasons['multiple cover trading symbols'] += 1
        continue
    fact_raw = (cohort / f"{identity['cik']}-facts.json").read_bytes()
    assert hashlib.sha256(fact_raw).hexdigest() == identity['factsSha256']
    facts = json.loads(fact_raw)['facts']
    numerator_tag = 'NetCashProvidedByUsedInOperatingActivities' if cash_flow else 'StockholdersEquity'
    numerator_rows = facts.get('us-gaap', {}).get(numerator_tag, {}).get('units', {}).get('USD', [])
    share_rows = facts.get('dei', {}).get('EntityCommonStockSharesOutstanding', {}).get('units', {}).get('shares', [])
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
        if cash_flow:
            flows = {(r['start'], Decimal(str(r['val']))) for r in matching(numerator_rows, filing, False)
                     if r['end'] == filing['report'] and 70 <= (date.fromisoformat(r['end']) - date.fromisoformat(r['start'])).days <= 290}
            if flows:
                earliest = min(begin for begin, _ in flows)
                flows = {(begin, amount) for begin, amount in flows if begin == earliest}
            numerator = {amount for _, amount in flows}
            flow_duration = (date.fromisoformat(filing['report']) - date.fromisoformat(next(iter(flows))[0])).days if len(flows) == 1 else None
        else:
            numerator = {Decimal(str(r['val'])) for r in matching(numerator_rows, filing) if r['end'] == filing['report']}
            flow_duration = None
        shares = {(r['end'], Decimal(str(r['val']))) for r in matching(share_rows, filing)
                  if filing['report'] <= r['end'] <= day and (date.fromisoformat(day) - date.fromisoformat(r['end'])).days <= 45}
        if shares:
            latest_date = max(d for d, _ in shares)
            shares = {(d, v) for d, v in shares if d == latest_date}
        if len(numerator) != 1 or len(shares) != 1:
            reasons['missing or ambiguous operating cash flow or share count' if cash_flow else 'missing or ambiguous book equity or share count'] += 1
            continue
        numerator_value, (share_date, share_count) = next(iter(numerator)), next(iter(shares))
        if not numerator_value.is_finite() or not share_count.is_finite() or share_count <= 0 or (not cash_flow and numerator_value <= 0):
            reasons['invalid operating cash flow or share count' if cash_flow else 'nonpositive equity or share count'] += 1
            continue
        price_index = min(bisect.bisect_right(calendar, share_date) - 1, bisect.bisect_left(calendar, day) - 1)
        if price_index < 0:
            reasons['no earlier exchange session'] += 1
            continue
        price_day = calendar[price_index]
        price = marks.get(price_day)
        if price is None or not active(member, price_day):
            reasons['missing active raw close'] += 1
            continue
        observations.append({'id': security, 'accepted': accepted, 'filing': filing, 'numerator': numerator_value, 'flowDuration': flow_duration,
                             'shareDate': share_date, 'shares': share_count, 'priceDate': price_day, 'close': price,
                             'ratio': numerator_value / (share_count * price) * 365 / flow_duration if cash_flow else numerator_value / (share_count * price)})

latest, events, detail = {}, [], []
for accepted, group in groupby(sorted(observations, key=lambda row: row['accepted']), key=lambda row: row['accepted']):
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
        cutoff = sorted(p['ratio'] for p in peers)[math.ceil(.75 * len(peers)) - 1]
        event = {'id': security, 'i': i, 'accession': row['filing']['accession'], 'accepted': row['filing']['accepted'],
                 'decisionDate': day, 'current': float(row['ratio']), 'prior': float(cutoff),
                 'signal': row['ratio'] > cutoff, 'peerCount': len(peers)}
        events.append(event)
        detail.append({**event, ('operatingCashFlow' if cash_flow else 'equity'): str(row['numerator']), 'shareDate': row['shareDate'],
                       'shareCount': str(row['shares']), **({'flowDuration': row['flowDuration']} if cash_flow else {}), 'priceDate': row['priceDate'], 'rawClose': str(row['close']),
                       'peers': [{'id': p['id'], 'accession': p['filing']['accession'], 'ratio': str(p['ratio'])} for p in peers]})
    for row in rows:
        latest[row['id']] = row

summary = {'manifestSha256': hashlib.sha256(raw).hexdigest(), 'rawPlanHash': plan_hash,
           'requestedIssuers': len(manifest['panel']), 'verifiedIssuers': len(verified), 'filings': len(seen),
           'rawSnapshots': len(raw_audit), 'rawMembershipExpected': sum(r['expected'] for r in raw_audit),
           'rawMembershipValid': sum(r['valid'] for r in raw_audit), ('cashFlowYieldObservations' if cash_flow else 'bookToMarketObservations'): len(observations),
           'eligibleEvents': len(events), 'positiveEvents': sum(e['signal'] for e in events),
           'exclusions': dict(reasons), 'originalInlineFactsValidated': False}
(dest / ('cash-flow-yield-audit.json' if cash_flow else 'book-to-market-audit.json')).write_text(json.dumps({'summary': summary, 'rawSnapshots': raw_audit, 'events': detail}, separators=(',', ':')))
result = {'strategy': 'original_quarterly_cash_flow_yield_rank' if cash_flow else 'original_quarterly_book_to_market_rank', 'holdSessions': 60,
          'universeHash': manifest['universeHash'], 'panel': list(verified.values()), 'audit': summary,
          'events': sorted(events, key=lambda e: (e['i'], e['id'], e['accession']))}
encoded = json.dumps(result, separators=(',', ':'), allow_nan=False).encode()
(dest / ('cash-flow-yield-events.json' if cash_flow else 'book-to-market-events.json')).write_bytes(encoded)
print(json.dumps({**summary, 'eventSha256': hashlib.sha256(encoded).hexdigest()}))
