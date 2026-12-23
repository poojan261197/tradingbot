"""Replay the frozen original-10-Q EPS signal, with daily portfolio accounting."""
import bisect
import collections
import datetime as dt
import hashlib
import json
import math
from pathlib import Path
import random
import statistics
import sys
from zoneinfo import ZoneInfo

root, evidence, output = map(Path, sys.argv[1:4])
raw = evidence.read_bytes()
filings = json.loads(raw)
universe = json.loads((root / 'sp500-membership/universe-bars.json').read_bytes())
assert filings['universeHash'] == universe['coverage']['snapshot_hash']
dates = universe['dates']
prices = {r['id']: {i: (o, c) for i, o, c in r['bars']} for r in universe['intervals']}
meta = {r['id']: r for r in universe['intervals']}
benchmark = json.loads((root / 'paper-candidate/protective-etfs.json').read_bytes())['prices']
for sym in ('SPY', 'AGG'):
    by_date = {b['t'][:10]: (b['o'], b['c']) for b in benchmark[sym]}
    prices[sym] = {i: by_date[d] for i, d in enumerate(dates) if d in by_date}

diagnostic_end = filings.get('diagnosticEnd', '2026-11-30')
if not '2026-01-05' <= diagnostic_end <= '2026-11-30':
    raise ValueError('Invalid diagnostic end')
start, cut, end = [dates.index(x) for x in ('2020-01-02', '2026-01-02', diagnostic_end)]
boundaries = (start, dates.index('2022-01-03'), dates.index('2024-01-02'), cut, end + 1)

def active(s, i):
    m = meta[s]
    return m['start'] <= dates[i] and (not m['end'] or dates[i] < m['end'])


def profit_factor(values):
    wins = sum(v for v in values if v > 0)
    losses = -sum(v for v in values if v < 0)
    return wins / losses if losses else None


def metrics(nav, trades, start_value=100000):
    returns = [b / a - 1 for a, b in zip([start_value] + nav[:-1], nav) if a > 0]
    dd, peak = 0, start_value
    for v in nav:
        peak = max(peak, v)
        dd = max(dd, 1 - v / peak)
    sd = statistics.stdev(returns) if len(returns) > 1 else 0
    return {'return': nav[-1] / start_value - 1, 'sharpe': statistics.mean(returns) / sd * math.sqrt(252) if sd else 0,
            'drawdown': dd, 'trades': len(trades), 'pf': profit_factor([t['pnl'] for t in trades]),
            'winRate': sum(t['pnl'] > 0 for t in trades) / len(trades) if trades else 0}


external_events = filings.get('strategy') is not None
holding_period = filings.get('holdSessions', 5) if external_events else 5
if not isinstance(holding_period, int) or not 1 <= holding_period <= 252:
    raise ValueError('Invalid frozen holding period')
events, missing_pair, bad_time = [], 0, 0
if external_events:
    seen = set()
    for event in filings['events']:
        i, s = event['i'], event['id']
        accepted = dt.datetime.fromisoformat(event['accepted'].replace('Z', '+00:00'))
        if (accepted.tzinfo is None or not start <= i <= end or not active(s, i)
                or dates[i] <= accepted.astimezone(ZoneInfo('America/New_York')).date().isoformat()
                or event['decisionDate'] >= dates[i]
                or event['accession'] in seen or not isinstance(event['signal'], bool)):
            raise ValueError('Invalid external event: ' + event['accession'])
        seen.add(event['accession'])
        events.append(event)
for item in filings.get('results', []):
    if not item['identity']:
        continue
    for filing in item['filings']:
        pair = filing['eps']
        if not pair:
            missing_pair += 1
            continue
        try:
            accepted = dt.datetime.fromisoformat(filing['accepted'].replace('Z', '+00:00'))
            if accepted.tzinfo is None:
                raise ValueError('Acceptance time has no timezone')
            accepted_day = accepted.astimezone(ZoneInfo('America/New_York')).date().isoformat()
        except (TypeError, ValueError, AttributeError):
            bad_time += 1
            continue
        i = bisect.bisect_right(dates, accepted_day)
        s = item['member']['id']
        if not start <= i <= end or not active(s, i):
            continue
        events.append({'id': s, 'i': i, 'accession': filing['accession'], 'accepted': filing['accepted'],
                       'current': pair['current']['val'], 'prior': pair['prior']['val'],
                       'signal': pair['current']['val'] > pair['prior']['val'] > 0})


def replay(chosen, begin, stop, cost, rename_marks=None):
    scheduled = collections.defaultdict(list)
    for e in chosen:
        if begin <= e['i'] < stop - 1:
            scheduled[e['i']].append(e)
    cash, held, trades, nav, skipped, locked = 100000., {}, [], [], [], []
    for i in range(begin, stop):
        for s, pos in list(held.items()):
            bar = prices[s].get(i)
            if not bar or not active(s, i):
                mark = (rename_marks or {}).get((s, dates[i]))
                if mark and mark['previousDate'] == dates[i-1]:
                    successor = mark['successorMarks'][0]
                    quantity = pos['qty'] * mark['rawSharesPerAdjustedShare'] * successor['ratio']
                    proceeds = quantity * successor['price'] * (1 - cost) - 1
                    cash += proceeds
                    trades.append({**pos, 'exit': i, 'pnl': proceeds - pos['basis'], 'locked': False,
                                   'renameSuccessor': successor['symbol']})
                    del held[s]
                    continue
                locked.append({'id': s, 'date': dates[i], 'reason': 'missing or inactive holding'})
                trades.append({**pos, 'exit': i, 'pnl': -pos['basis'], 'locked': True})
                del held[s]
                continue
            if i >= pos['exitDue'] or i == stop - 1:
                revenue = pos['qty'] * bar[0] * (1 - cost) - 1
                cash += revenue
                trades.append({**pos, 'exit': i, 'pnl': revenue - pos['basis'], 'locked': False})
                del held[s]
        opened = cash + sum(pos['qty'] * prices[s][i][0] for s, pos in held.items())
        for e in sorted(scheduled[i], key=lambda x: x['id']):
            s = e['id']
            bar = prices[s].get(i)
            budget = opened * .0125
            if s in held or not bar or not active(s, i) or budget > cash or budget <= 1:
                skipped.append(e['accession'])
                continue
            qty = (budget - 1) / (bar[0] * (1 + cost))
            cash -= budget
            held[s] = {'id': s, 'entry': i, 'exitDue': min(i+holding_period, stop-1), 'qty': qty, 'basis': budget,
                       'accession': e['accession']}
        nav.append(cash + sum(pos['qty'] * prices[s][i][1] for s, pos in held.items()))
    summary = metrics(nav, trades)
    summary.update(skipped=len(skipped), locked=len(locked))
    blocks = []
    for a, b in zip(boundaries, boundaries[1:]):
        a, b = max(begin, a), min(stop, b)
        if a >= b:
            continue
        block = metrics(nav[a-begin:b-begin], [t for t in trades if a <= t['entry'] < b],
                        nav[a-begin-1] if a > begin else 100000)
        blocks.append({'start': dates[a], 'end': dates[b-1], **block})
    return {**summary, 'blocks': blocks}, trades, nav


def control(begin, stop, weights):
    cash, holdings, nav = 100000., {}, []
    for i in range(begin, stop):
        if i == stop-1:
            for s, qty in holdings.items():
                cash += qty * prices[s][i][0] * .999 - 1
            holdings.clear()
        elif i == begin or (len(weights) > 1 and dates[i][:7] != dates[i-1][:7]):
            eq = cash + sum(qty * prices[s][i][0] for s, qty in holdings.items())
            deltas = {s: eq * w - holdings.get(s, 0) * prices[s][i][0] for s,w in weights.items()}
            for s, dollars in sorted(deltas.items(), key=lambda p:p[1]):
                if abs(dollars) < 1:
                    continue
                if dollars > 0:
                    dollars = min(dollars, max(0,(cash-1)/1.001))
                if abs(dollars) < 1:
                    continue
                cash -= dollars + abs(dollars)*.001 + 1
                holdings[s] = holdings.get(s,0) + dollars/prices[s][i][0]
        nav.append(cash + sum(qty * prices[s][i][1] for s,qty in holdings.items()))
    return metrics(nav, [])


def quantile(values, p):
    vals = sorted(v for v in values if v is not None)
    return vals[math.ceil(p * len(vals))-1] if vals else None


def test(begin, stop, seed):
    chosen = [e for e in events if e['signal']]
    base, trades, nav = replay(chosen, begin, stop, .001)
    stress, _, _ = replay(chosen, begin, stop, .002)
    pools = collections.defaultdict(list)
    for e in events:
        if begin <= e['i'] < stop - 1:
            block = bisect.bisect_right(boundaries, e['i']) - 1
            pools[(e['id'], block)].append(e)
    rng = random.Random(seed)
    nulls = []
    for _ in range(256):
        randomized = [e for pool in pools.values() for e in rng.sample(pool, sum(e['signal'] for e in pool))]
        m, _, _ = replay(randomized, begin, stop, .001)
        nulls.append(m)
    control_metrics = {'n': len(nulls),'p95Sharpe': quantile([m['sharpe'] for m in nulls], .95),
                       'p95PF': quantile([m['pf'] for m in nulls], .95)}
    if external_events:
        control_metrics.update(p975Sharpe=quantile([m['sharpe'] for m in nulls], .975),
                               p975PF=quantile([m['pf'] for m in nulls], .975))
    return {'base': base, 'stress': stress, 'spy': control(begin,stop,{'SPY':1}),
            'static': control(begin,stop,{'SPY':.3,'AGG':.2}),
            'null': control_metrics, 'trades': trades, 'nav': nav}

result = {'filingsSha256': hashlib.sha256(raw).hexdigest(), 'universeHash': filings['universeHash'],
          'panel': len(filings['panel']), 'verified': len(filings['panel']) if external_events else sum(bool(r['identity']) for r in filings['results']),
          'eligibleEvents': len(events), 'positiveEvents': sum(e['signal'] for e in events), 'missingPair': missing_pair, 'badTime': bad_time,
          'events': events, 'historical': test(start,cut,230120), 'holdout': test(cut,end+1,230121)}
if external_events:
    result.update(strategy=filings['strategy'], sourceAudit=filings['audit'])
    if 'holdSessions' in filings:
        result['holdSessions'] = holding_period
    if 'diagnosticEnd' in filings:
        result['diagnosticEnd'] = diagnostic_end
marks_raw = (root / 'sp500-membership/terminal-marks.json').read_bytes()
marks = json.loads(marks_raw)
assert marks['universeSha256'] == hashlib.sha256((root / 'sp500-membership/universe-bars.json').read_bytes()).hexdigest()
rename_marks = {(m['event']['security_id'], m['availableDate']):m for m in marks['marks']
                if m['event']['kind'] == 'rename' and m['event']['effective_date'] == m['availableDate']
                and len(m['successorMarks']) == 1 and m['successorMarks'][0]['date'] == m['availableDate']}
chosen = [e for e in events if e['signal']]
rename_base, rename_trades, _ = replay(chosen, start, cut, .001, rename_marks)
rename_stress, _, _ = replay(chosen, start, cut, .002, rename_marks)
result['renameSensitivity'] = {'base': rename_base, 'stress': rename_stress,
                               'settled': [t for t in rename_trades if 'renameSuccessor' in t],
                               'marksSha256': hashlib.sha256(marks_raw).hexdigest()}
output.write_text(json.dumps(result, separators=(',',':'), allow_nan=False))
summary = {k:v for k,v in result.items() if k not in ('events','historical','holdout')}
for part in ('historical','holdout'):
    summary[part] = {k:v for k,v in result[part].items() if k not in ('trades','nav')}
summary['evidenceSha256'] = hashlib.sha256(output.read_bytes()).hexdigest()
print(json.dumps(summary, allow_nan=False))
