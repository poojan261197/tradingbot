"""Original annual filing financial-strength diagnostic, with explicit complete inputs."""
import bisect
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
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
assert manifest['universeHash'] == universe['coverage']['snapshot_hash']
assert len(manifest['panel']) == 48
calendar = universe['dates']
ny = ZoneInfo('America/New_York')
revenues = ('RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet')


def active(member, day):
    return member['start'] <= day and (not member['end'] or day < member['end'])


def days(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def annual_filings(columns):
    for i, form in enumerate(columns['form']):
        if form == '10-K':
            yield {k: columns[v][i] for k, v in (
                ('accession', 'accessionNumber'), ('accepted', 'acceptanceDateTime'),
                ('filed', 'filingDate'), ('report', 'reportDate'))}


def original_value(index, tag, filing, flow, end=None):
    period = end or filing['report']
    rows = index.get(tag, {}).get(filing['accession'], ())
    eligible = {(row.get('start'), Decimal(str(row['val'])))
                for row in rows if row['form'] == '10-K'
                and row['filed'] == filing['filed'] and row['end'] == period
                and ((flow and row.get('start') and 350 <= days(row['start'], period) + 1 <= 380)
                     or (not flow and not row.get('start')))}
    if len(eligible) != 1:
        return None
    _, value = next(iter(eligible))
    return value if value.is_finite() else None


def long_debt(index, filing):
    total = original_value(index, 'LongTermDebt', filing, False)
    current = original_value(index, 'LongTermDebtCurrent', filing, False)
    noncurrent = original_value(index, 'LongTermDebtNoncurrent', filing, False)
    components = current + noncurrent if current is not None and noncurrent is not None else None
    if total is not None and components is not None and total != components:
        return None
    return total if total is not None else components


def record(index, filing):
    period = filing['report']
    starts = {row['start'] for row in index.get('NetIncomeLoss', {}).get(filing['accession'], ())
              if row['form'] == '10-K' and row['filed'] == filing['filed']
              and row['end'] == period and row.get('start')
              and 350 <= days(row['start'], period) + 1 <= 380}
    if len(starts) != 1:
        return {}
    opening = (date.fromisoformat(next(iter(starts))) - timedelta(days=1)).isoformat()
    values = {
        'income': original_value(index, 'NetIncomeLoss', filing, True),
        'cfo': original_value(index, 'NetCashProvidedByUsedInOperatingActivities', filing, True),
        'assets': original_value(index, 'Assets', filing, False),
        'openingAssets': original_value(index, 'Assets', filing, False, opening),
        'currentAssets': original_value(index, 'AssetsCurrent', filing, False),
        'currentLiabilities': original_value(index, 'LiabilitiesCurrent', filing, False),
        'debt': long_debt(index, filing),
        'issuance': original_value(index, 'ProceedsFromIssuanceOfCommonStock', filing, True),
        'grossProfit': original_value(index, 'GrossProfit', filing, True),
    }
    for tag in revenues:
        revenue = original_value(index, tag, filing, True)
        if revenue is not None:
            values.update(revenue=revenue, revenueTag=tag)
            break
    return values


verified, events, counts, reasons, missing = {}, [], Counter(), Counter(), Counter()
seen = set()
submission_hashes = {}
for issuer in manifest['results']:
    identity, member = issuer['identity'], issuer['member']
    if not identity:
        reasons['unverifiedIssuer'] += 1
        continue
    security = member['id']
    verified[security] = member
    cik = identity['cik']
    document = (cohort / f'{cik}-facts.json').read_bytes()
    assert hashlib.sha256(document).hexdigest() == identity['factsSha256']
    facts = json.loads(document)['facts']['us-gaap']
    concepts = ('NetIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities', 'Assets',
                'AssetsCurrent', 'LiabilitiesCurrent', 'LongTermDebt', 'LongTermDebtCurrent',
                'LongTermDebtNoncurrent', 'ProceedsFromIssuanceOfCommonStock', 'GrossProfit', *revenues)
    index = {}
    for tag in concepts:
        grouped = defaultdict(list)
        for fact in facts.get(tag, {}).get('units', {}).get('USD', []):
            grouped[fact['accn']].append(fact)
        index[tag] = grouped
    sub_path = cohort / f'{cik}-sub.json'
    sub_raw = sub_path.read_bytes()
    submission_hashes[sub_path.name] = hashlib.sha256(sub_raw).hexdigest()
    sub = json.loads(sub_raw)
    filings = list(annual_filings(sub['filings']['recent']))
    for archive in sub['filings'].get('files', []):
        path = cohort / archive['name']
        if path.exists():
            archive_raw = path.read_bytes()
            submission_hashes[path.name] = hashlib.sha256(archive_raw).hexdigest()
            filings.extend(annual_filings(json.loads(archive_raw)))
        elif archive['filingTo'] >= '2018-01-01' and archive['filingFrom'] <= '2026-11-30':
            counts['missingRelevantSubmissionArchives'] += 1
    original = {}
    for filing in filings:
        if filing['accession'] in original:
            assert filing == original[filing['accession']]
        original[filing['accession']] = filing
    prior = defaultdict(list)
    for filing in sorted(original.values(), key=lambda f: f['accepted']):
        if not '2018-01-01' <= filing['filed'] <= '2026-11-30' or not filing['report']:
            continue
        assert filing['accession'] not in seen
        seen.add(filing['accession'])
        accepted = datetime.fromisoformat(filing['accepted'].replace('Z', '+00:00'))
        assert accepted.tzinfo is not None
        day = accepted.astimezone(ny).date().isoformat()
        values = record(index, filing)
        comparable = [r for p, records in prior.items()
                      if 350 <= days(p, filing['report']) <= 380
                      for r in records if r[0] < accepted]
        prior[filing['report']].append((accepted, filing, values))
        if day < calendar[0] or not active(member, day):
            continue
        counts['annualMembershipFilings'] += 1
        if len(comparable) != 1:
            reasons['missingOrAmbiguousPriorYear'] += 1
            continue
        _, previous_filing, previous = comparable[0]
        common_fields = ('income', 'assets', 'openingAssets', 'debt', 'currentAssets',
                         'currentLiabilities', 'grossProfit', 'revenue', 'revenueTag')
        missing_fields = [f'current.{f}' for f in (*common_fields, 'cfo', 'issuance')
                          if values.get(f) is None]
        missing_fields += [f'prior.{f}' for f in common_fields if previous.get(f) is None]
        if missing_fields:
            reasons['missingOrAmbiguousFacts'] += 1
            missing.update(missing_fields)
            continue
        if (values['revenueTag'] != previous['revenueTag']
            or any(v[k] <= 0 for v in (values, previous)
                   for k in ('assets', 'openingAssets', 'currentLiabilities', 'revenue'))
            or any(v[k] < 0 for v in (values, previous) for k in ('debt', 'currentAssets'))
            or values['issuance'] < 0):
            reasons['incompatibleOrInvalidFacts'] += 1
            continue
        i = bisect.bisect_right(calendar, day)
        if i >= len(calendar) or not active(member, calendar[i]):
            reasons['outsideMembershipAtNextOpen'] += 1
            continue
        def roa(v):
            return v['income'] / v['openingAssets']
        def leverage(v):
            return v['debt'] / ((v['assets'] + v['openingAssets']) / 2)
        signals = {'roa': roa(values) > 0, 'cfo': values['cfo'] > 0,
                   'deltaRoa': roa(values) > roa(previous), 'accrual': values['cfo'] > values['income'],
                   'deltaLeverage': leverage(values) < leverage(previous),
                   'deltaLiquidity': values['currentAssets'] / values['currentLiabilities'] > previous['currentAssets'] / previous['currentLiabilities'],
                   'noIssuance': values['issuance'] == 0,
                   'deltaMargin': values['grossProfit'] / values['revenue'] > previous['grossProfit'] / previous['revenue'],
                   'deltaTurnover': values['revenue'] / values['openingAssets'] > previous['revenue'] / previous['openingAssets']}
        score = sum(signals.values())
        events.append({'id': security, 'i': i, 'accession': filing['accession'], 'accepted': filing['accepted'],
                       'decisionDate': day, 'signal': score >= 8, 'score': score, 'components': signals,
                       'current': {'filing': filing, 'facts': {k: str(v) for k, v in values.items()}},
                       'prior': {'filing': previous_filing, 'facts': {k: str(v) for k, v in previous.items()}}})

audit = {'manifestSha256': hashlib.sha256(raw).hexdigest(), 'requestedIssuers': len(manifest['panel']),
         'verifiedQuarterlyIdentities': len(verified), 'annualFilingsSeen': len(seen), **counts,
         'eligibleEvents': len(events), 'positiveEvents': sum(e['signal'] for e in events),
         'scoreCounts': dict(sorted(Counter(e['score'] for e in events).items())),
         'exclusions': dict(reasons), 'missingFields': dict(missing),
         'annualInlineFactsAndIdentityValidated': False, 'submissionSnapshotHashes': submission_hashes}
result = {'strategy': 'original_annual_piotroski_strength', 'holdSessions': 60,
          'universeHash': manifest['universeHash'], 'panel': list(verified.values()), 'audit': audit,
          'events': sorted(events, key=lambda e: (e['i'], e['id'], e['accession']))}
out = dest / 'events.json'
out.write_text(json.dumps(result, separators=(',', ':'), allow_nan=False), encoding='utf-8')
print(json.dumps({k: v for k, v in audit.items() if k != 'submissionSnapshotHashes'} |
                 {'sha256': hashlib.sha256(out.read_bytes()).hexdigest()}))
