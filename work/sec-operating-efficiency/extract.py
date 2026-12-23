"""Original quarterly sales-to-assets efficiency and prior comparable quarter."""
import bisect
from collections import Counter, defaultdict
from datetime import date, datetime
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

root, cohort, dest=map(Path,sys.argv[1:4])
dest.mkdir(parents=True,exist_ok=True)
raw=(cohort/'filing-events.json').read_bytes()
manifest=json.loads(raw)
universe=json.loads((root/'sp500-membership/universe-bars.json').read_bytes())
assert manifest['universeHash']==universe['coverage']['snapshot_hash'] and len(manifest['panel'])==48
calendar=universe['dates']
ny=ZoneInfo('America/New_York')


def active(member,day):
    return member['start']<=day and (not member['end'] or day<member['end'])


def fact_values(rows,filing):
    values={Decimal(str(fact['val'])) for fact in rows.get(filing['accession'],[])
            if fact['form']=='10-Q' and fact['filed']==filing['filed']
            and fact['end']==filing['report'] and not fact.get('start')}
    if len(values)!=1 or not all(v.is_finite() and v>0 for v in values):
        return None
    return next(iter(values))


def revenue_value(rows,filing):
    values={(Decimal(str(f['val'])),(date.fromisoformat(f['end'])-date.fromisoformat(f['start'])).days+1)
            for f in rows.get(filing['accession'],[]) if f['form']=='10-Q' and f['filed']==filing['filed']
            and f['end']==filing['report'] and f.get('start')
            and 75<=(date.fromisoformat(f['end'])-date.fromisoformat(f['start'])).days+1<=100}
    if len(values)!=1 or not all(v.is_finite() and v>0 for v,_ in values):
        return None
    return next(iter(values))

verified, reasons, counts, seen, events = {}, Counter(), Counter(), set(), []
for issuer in manifest['results']:
    member,identity=issuer['member'],issuer['identity']
    if not identity:
        reasons['unverifiedIssuer']+=1
        continue
    security=member['id']
    verified[security]=member
    data=(cohort/f"{identity['cik']}-facts.json").read_bytes()
    assert hashlib.sha256(data).hexdigest()==identity['factsSha256']
    facts=json.loads(data)['facts']['us-gaap']
    concepts={}
    for tag in ('Assets','RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet'):
        indexed=defaultdict(list)
        for fact in facts.get(tag,{}).get('units',{}).get('USD',[]):
            indexed[fact['accn']].append(fact)
        concepts[tag]=indexed
    prior_ratios=defaultdict(list)
    for filing in sorted(issuer['filings'],key=lambda f:f['accepted']):
        accession=filing['accession']
        assert accession not in seen
        seen.add(accession)
        accepted=datetime.fromisoformat(filing['accepted'].replace('Z','+00:00'))
        if accepted.tzinfo is None:
            raise ValueError('Missing acceptance timezone')
        day=accepted.astimezone(ny).date().isoformat()
        if not active(member,day):
            reasons['outsideMembershipAtAcceptance']+=1
            continue
        assets=fact_values(concepts['Assets'],filing)
        revenue=None
        for tag in ('RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet'):
            revenue=revenue_value(concepts[tag],filing)
            if revenue is not None:
                break
        if assets is None or revenue is None:
            reasons['missingOrAmbiguousRevenueAssets']+=1
            continue
        sales,duration=revenue
        ratio=sales*Decimal(365)/Decimal(duration)/assets
        report=date.fromisoformat(filing['report'])
        counts['validEfficiencyRatios']+=1
        previous_dates={period:[r for r in rows if r['time']<accepted and r['revenueTag']==tag]
            for period,rows in prior_ratios.items() if 350<=(report-period).days<=380}
        previous_dates={period:rows for period,rows in previous_dates.items() if rows}
        current={'time':accepted,'accepted':filing['accepted'],'accession':accession,'report':report.isoformat(),
                 'assets':str(assets),'revenue':str(sales),'duration':duration,'revenueTag':tag,'ratio':ratio}
        if len(previous_dates)==1:
            records=next(iter(previous_dates.values()))
            previous=max(records,key=lambda r:r['time'])
            i=bisect.bisect_right(calendar,day)
            if i>=len(calendar) or not active(member,calendar[i]):
                reasons['outsideMembershipAtNextOpen']+=1
            else:
                counts['eligibleComparablePairs']+=1
                events.append({'id':security,'i':i,'accession':accession,'accepted':filing['accepted'],
                    'decisionDate':day,'signal':ratio>previous['ratio'],
                    'current':{k:str(v) if k=='ratio' else v for k,v in current.items() if k!='time'},
                    'prior':{k:str(v) if k=='ratio' else v for k,v in previous.items() if k!='time'}})
        else:
            reasons['missingOrAmbiguousPriorYearReport']+=1
        prior_ratios[report].append(current)

audit={'manifestSha256':hashlib.sha256(raw).hexdigest(),'requestedIssuers':len(manifest['panel']),
    'verifiedIssuers':len(verified),'filings':len(seen),**counts,'eligibleEvents':len(events),
    'positiveEvents':sum(e['signal'] for e in events),'exclusions':dict(reasons),'originalInlineFactsValidated':False}
result={'strategy':'original_quarterly_operating_efficiency_improvement','holdSessions':60,
    'universeHash':manifest['universeHash'],'panel':list(verified.values()),'audit':audit,
    'events':sorted(events,key=lambda e:(e['i'],e['id'],e['accession']))}
out=dest/'events.json'
out.write_text(json.dumps(result,separators=(',',':'),allow_nan=False),encoding='utf-8')
print(json.dumps(audit|{'sha256':hashlib.sha256(out.read_bytes()).hexdigest()}))
