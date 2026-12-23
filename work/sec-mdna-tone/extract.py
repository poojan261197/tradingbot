"""Score original 10-Q MD&A with the frozen 2018 financial sentiment list."""
import bisect
import collections
import csv
import datetime as dt
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from zoneinfo import ZoneInfo

base,pilot_dir,release_dir,dest = map(Path,sys.argv[1:5])
manifest_raw = (dest/'filings.json').read_bytes()
manifest = json.loads(manifest_raw)
assert manifest['pilotSha256'] == hashlib.sha256((pilot_dir/'filing-events.json').read_bytes()).hexdigest()
universe = json.loads((base/'sp500-membership/universe-bars.json').read_bytes())
assert manifest['universeHash'] == universe['coverage']['snapshot_hash']
dates = universe['dates']
start,end = dates.index('2020-01-02'),dates.index('2026-11-30')
zone = ZoneInfo('America/New_York')
links = {v['accession']:v for v in json.loads((release_dir/'disclosure-audit.json').read_bytes())['links'] if 'periodEvidence' in v}

class VisibleText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts=[]
        self.hidden=0
    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','ix:hidden','ix:header'):
            self.hidden+=1
    def handle_endtag(self, tag):
        if tag in ('script','style','ix:hidden','ix:header'):
            self.hidden=max(0,self.hidden-1)
    def handle_data(self,data):
        if not self.hidden and data.strip():
            self.parts.append(data.strip())

start_heading = re.compile(r'\bitem\s*2\s*[.\-–:]?\s*management\s*(?:[’\']\s*s|s)?\s+discussion\s+and\s+analysis\b',re.I)
end_heading = re.compile(r'\bitem\s*3\s*[.\-–:]?\s*(?:quantitative\s+and\s+qualitative\s+disclosures|market\s+risk)|\bitem\s*4\s*[.\-–:]?\s*controls\s+and\s+procedures',re.I)
words = re.compile(r'[A-Za-z]+')

def extract(text):
    parser=VisibleText()
    parser.feed(text)
    text=' '.join(' '.join(parser.parts).split())
    starts=list(start_heading.finditer(text)); ends=list(end_heading.finditer(text))
    candidates=[]
    for i,a in enumerate(starts):
        b=next((m for m in ends if m.start()>a.end()),None)
        if b is None or i+1<len(starts) and starts[i+1].start()<b.start():
            continue
        section=text[a.end():b.start()]
        tokens=words.findall(section.upper())
        if 350<=len(tokens)<=40000:
            candidates.append((len(tokens),section,tokens,a.group(),b.group()))
    return max(candidates,key=lambda c:c[0]) if candidates else None

source = json.loads((dest/'dictionary-source.json').read_bytes())
dictionary_raw=(dest/'dictionary.csv').read_bytes()
assert source['sha256']==hashlib.sha256(dictionary_raw).hexdigest()
assert source['sha256']=='8fc9dbfc2e66e0c1a99e8f03fb30f5e255f7bd401d33b63facd2c85a2d061729'
dictionary=list(csv.DictReader(dictionary_raw.decode('utf-8-sig').splitlines()))
positive={v['Word'] for v in dictionary if 0<int(v['Positive'])<=2018}
negative={v['Word'] for v in dictionary if 0<int(v['Negative'])<=2018}
assert positive and negative

def cached(f):
    if f['cache']=='release':
        return release_dir/'original-10q'/(f['accession']+'.htm')
    if f['cache']=='pilot':
        return pilot_dir/(f['accession']+'-cover.htm')
    return dest/'original-10q'/(f['accession']+'.htm')

scores=[]
for filing in manifest['filings']:
    result={**filing}
    scores.append(result)
    if filing['error']:
        result['reason']='source error'
        continue
    raw=cached(filing).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=filing['sha256']:
        raise ValueError('Source hash mismatch: '+filing['accession'])
    section=extract(raw.decode('utf8','replace'))
    if section is None:
        result['reason']='no valid MD&A section'
        continue
    count,text,tokens,heading,ending=section
    pos=sum(w in positive for w in tokens); neg=sum(w in negative for w in tokens)
    result.update(reason='scored',words=count,positive=pos,negative=neg,tone=(pos-neg)/count,
                  sectionSha256=hashlib.sha256(text.encode()).hexdigest(),startHeading=heading,endHeading=ending,
                  beginSample=text[:180],endSample=text[-180:])

by_security=collections.defaultdict(list)
for score in scores:
    by_security[score['id']].append(score)
member={m['id']:m for m in manifest['panel']}
events=[]; candidates=[]
for score in scores:
    if score['reference']:
        continue
    rec={'id':score['id'],'accession':score['accession'],'report':score['report']}
    candidates.append(rec)
    if score['reason']!='scored':
        rec['reason']='current document unscored'
        continue
    report=dt.date.fromisoformat(score['report'])
    refs=[r for r in by_security[score['id']] if 350<=(report-dt.date.fromisoformat(r['report'])).days<=380 and r['accepted']<score['accepted']]
    if len(refs)!=1 or refs[0]['reason']!='scored' or refs[0]['cik']!=score['cik']:
        rec['reason']='missing or ambiguous scored prior-year filing'
        continue
    ref=refs[0]
    accepted=dt.datetime.fromisoformat(score['accepted'].replace('Z','+00:00'))
    if accepted.tzinfo is None:
        raise ValueError('No acceptance zone')
    day=accepted.astimezone(zone).date().isoformat()
    i=bisect.bisect_right(dates,day)
    m=member[score['id']]
    if not start<=i<=end or dates[i]<m['start'] or (m['end'] and dates[i]>=m['end']):
        rec['reason']='outside membership or calendar'
        continue
    rec.update(reason='eligible',reference=ref['accession'],earlierAccepted=ref['accepted'],currentTone=score['tone'],priorTone=ref['tone'],
               originalReleaseLink=links.get(score['accession'],{}).get('releaseAccession'))
    events.append({'id':score['id'],'i':i,'accession':score['accession'],'accepted':score['accepted'],'decisionDate':day,
                   'reference':ref['accession'],'referenceAccepted':ref['accepted'],'currentTone':score['tone'],'priorTone':ref['tone'],
                   'signal':score['tone']>ref['tone']})
summary={'manifestSha256':hashlib.sha256(manifest_raw).hexdigest(),'dictionarySha256':source['sha256'],'positiveWords':len(positive),
         'negativeWords':len(negative),'filings':len(scores),'scored':sum(s['reason']=='scored' for s in scores),
         'referencesScored':sum(s['reference'] and s['reason']=='scored' for s in scores),'eligible':len(events),
         'signals':sum(e['signal'] for e in events),'reasonCounts':dict(collections.Counter(r['reason'] for r in candidates))}
(dest/'mdna-audit.json').write_text(json.dumps({'summary':summary,'scores':scores,'decisions':candidates},separators=(',',':')))
result={'strategy':'mdna_tone_change','holdSessions':20,'universeHash':manifest['universeHash'],'panel':manifest['panel'],'audit':summary,
        'events':sorted(events,key=lambda e:(e['i'],e['id'],e['accession']))}
raw=json.dumps(result,separators=(',',':')).encode()
(dest/'mdna-events.json').write_bytes(raw)
print(json.dumps({**summary,'eventSha256':hashlib.sha256(raw).hexdigest()}))
