#!/usr/bin/env python3
"""Aggregates blind judge scores for one round (see build_judge_items.py).

Usage: tools/aggregate_judge.py --round r1 --baseline base --candidate shortids
Prints judge agreement between the two passes, mean scores per model and variant, and the change in the mean score (candidate minus baseline)
per episode with better/worse/same counts (threshold 0.05) and a two-sided sign test. Scores are 1-5; differences of about 0.1-0.2 are within
judge noise unless they repeat across episodes and models.
"""
import argparse, collections, glob, json, math, os, statistics as st, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CRIT = ['accuracy', 'completeness', 'usefulness', 'overall']


def sign_p(w, l):
    n = w + l
    return 1.0 if n == 0 else min(1.0, 2 * sum(math.comb(n, k) for k in range(0, min(w, l) + 1)) / 2 ** n)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--round', required=True)
    ap.add_argument('--baseline', required=True)
    ap.add_argument('--candidate', required=True)
    args = ap.parse_args()
    jd = os.path.join(ROOT, 'judge', args.round)
    key = json.load(open(os.path.join(jd, '_key_private.json')))
    rows = []
    for f in sorted(glob.glob(os.path.join(jd, 'results', 'ep*_pass*.json'))):
        r = json.load(open(f))
        for s in r['scores']:
            k = key.get(s['item'])
            if k:
                rows.append({**k, **{c: s[c] for c in CRIT}, 'pass': r['pass'], 'flags': len(s.get('unsupported_claims') or [])})
    print('scored items:', len(rows), 'of', len(key))
    if not rows:
        print('no scores found in', os.path.join(jd, 'results'), '(expected ep<E>_pass<P>.json files)')
        return 1
    by = collections.defaultdict(dict)
    for r in rows:
        by[(r['run'], r['index'])][r['pass']] = r
    pairs = [(v[1], v[2]) for v in by.values() if 1 in v and 2 in v]
    for c in CRIT:
        a = [p[0][c] for p in pairs]
        b = [p[1][c] for p in pairs]
        print(f'agreement {c}: texts {len(pairs)}, exact {sum(x == y for x, y in zip(a, b)) / len(a):.2f}, within 1 {sum(abs(x - y) <= 1 for x, y in zip(a, b)) / len(a):.2f}')
    texts = []
    for v in by.values():
        ps = list(v.values())
        b = ps[0]
        texts.append({'model': b['model'], 'variant': b['variant'], 'episode': b['episode'], **{c: st.mean(p[c] for p in ps) for c in CRIT}, 'flags': st.mean(p['flags'] for p in ps)})
    models = sorted({t['model'] for t in texts})
    print('\nmodel | variant | texts | accuracy | completeness | usefulness | overall | unsupported flags per score')
    for m in models:
        for v in (args.baseline, args.candidate):
            t = [x for x in texts if x['model'] == m and x['variant'] == v]
            if t:
                print(f'{m} | {v} | {len(t)} | ' + ' | '.join(f'{st.mean(x[c] for x in t):.2f}' for c in CRIT) + f' | {st.mean(x["flags"] for x in t):.2f}')
    print(f'\nchange in mean score, {args.candidate} minus {args.baseline}, per episode; better/worse/same (threshold 0.05)')
    for m in models + ['all models']:
        for c in CRIT:
            d = []
            for ep in range(1, 9):
                for mm in (models if m == 'all models' else [m]):
                    a = [x[c] for x in texts if x['model'] == mm and x['variant'] == args.baseline and x['episode'] == ep]
                    b = [x[c] for x in texts if x['model'] == mm and x['variant'] == args.candidate and x['episode'] == ep]
                    if a and b:
                        d.append(st.mean(b) - st.mean(a))
            if d:
                w, l = sum(x > 0.05 for x in d), sum(x < -0.05 for x in d)
                print(f'  {m} {c}: mean {st.mean(d):+.2f} over {len(d)} pairs; better/worse/same {w}/{l}/{len(d) - w - l}; sign test p {sign_p(w, l):.3f}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
