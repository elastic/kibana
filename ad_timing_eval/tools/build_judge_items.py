#!/usr/bin/env python3
"""Builds blind text-quality judge inputs from saved runs (optional experiment E5: are the written descriptions as good as before?).

For two (or more) variants and one or more models it takes the discoveries of the first N completed runs per cell, keeps only "pure" discoveries
(at least 70% of the cited alerts come from one episode), and writes, per episode and pass, a shuffled items file with model and variant hidden.
The key that maps item ids back to runs is written to judge/<round>/_key_private.json: do NOT show it to the judges.

Usage:
  tools/build_judge_items.py --round r1 --scenario PB --variants base,shortids --models gpt6sol,opus5 --cells 8 --env <ENV_LABEL>
Writes judge/<round>/ep<E>_pass<P>_items.json (16 files for 8 episodes x 2 passes) and judge/<round>/results/ (empty, the judges write there).
Needs data/episode_map_<ENV_LABEL>.json (node tools/score_quality.js build-map) and the saved raw/generation.json of each run.
"""
import argparse, collections, glob, json, os, random, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--round', required=True, help='name of this judge round (a folder under judge/)')
    ap.add_argument('--scenario', default='PB')
    ap.add_argument('--variants', required=True)
    ap.add_argument('--models', required=True)
    ap.add_argument('--env', default=os.environ.get('ENV_LABEL', 'peer'))
    ap.add_argument('--cells', type=int, default=8, help='runs per model and variant (the first N completed repeats)')
    args = ap.parse_args()
    variants = args.variants.split(',')
    models = args.models.split(',')
    mp = json.load(open(os.path.join(ROOT, 'data', f'episode_map_{args.env}.json')))
    emap, per_ep = mp['map'], mp['perEpisode']
    out = os.path.join(ROOT, 'judge', args.round)
    os.makedirs(os.path.join(out, 'results'), exist_ok=True)
    cells = collections.defaultdict(list)
    for d in glob.glob(os.path.join(ROOT, 'data', 'runs', f'{args.scenario}-*-pipeline-n95-r*')):
        f = os.path.join(d, 'run.json')
        if not os.path.exists(f):
            continue
        run = json.load(open(f))  # labels come from run.json, so they may contain "-"
        variant, model, rep = run.get('variant'), run.get('model'), run.get('repeat')
        if run.get('scenario') != args.scenario or run.get('env') != args.env or variant not in variants or model not in models:
            continue
        if run.get('status') != 'completed' or not os.path.exists(os.path.join(d, 'raw', 'generation.json')):
            continue
        cells[(model, variant)].append((int(rep), d))
    items = collections.defaultdict(list)
    for (model, variant), lst in sorted(cells.items()):
        for rep, d in sorted(lst)[:args.cells]:
            gen = json.load(open(os.path.join(d, 'raw', 'generation.json')))['data']
            for i, x in enumerate(gen):
                eps = collections.Counter(emap.get(a) for a in x['alert_ids'])
                ep, n = eps.most_common(1)[0]
                if ep is None or n < 0.7 * len(x['alert_ids']):
                    continue
                items[ep].append({'run': os.path.basename(d), 'variant': variant, 'model': model, 'rep': rep, 'index': i, 'episode': ep,
                                  'alerts_cited': len(x['alert_ids']), 'title': x['title'], 'summary': x['summary_markdown'],
                                  'entity_summary': x.get('entity_summary_markdown', ''), 'details': x['details_markdown'],
                                  'mitre': x.get('mitre_attack_tactics', [])})
    key = {}
    for ep, lst in sorted(items.items()):
        for p in (1, 2):
            rnd = random.Random(f'ad-timing-judge-{args.round}-{ep}-{p}')
            order = lst[:]
            rnd.shuffle(order)
            ids = [f'O{ep}P{p}-{k + 1:02d}' for k in range(len(order))]
            pub = [{'item': ids[k], 'alerts_cited': o['alerts_cited'], 'title': o['title'], 'summary': o['summary'], 'entity_summary': o['entity_summary'],
                    'details': o['details'], 'mitre_tactics': o['mitre']} for k, o in enumerate(order)]
            json.dump({'episode': int(ep), 'episode_alert_count': per_ep[str(ep)], 'items': pub}, open(os.path.join(out, f'ep{ep}_pass{p}_items.json'), 'w'), indent=1)
            for k, o in enumerate(order):
                key[ids[k]] = {k2: o[k2] for k2 in ('run', 'variant', 'model', 'rep', 'index', 'episode')}
    kp = os.path.join(out, '_key_private.json')
    json.dump(key, open(kp, 'w'), indent=1)
    os.chmod(kp, 0o600)
    print('cells used:', {f'{m}/{v}': min(len(l), args.cells) for (m, v), l in sorted(cells.items())})
    for ep, lst in sorted(items.items()):
        print('episode', ep, 'texts', len(lst))
    print('total texts', sum(len(l) for l in items.values()), '-> scores expected', 2 * sum(len(l) for l in items.values()))
    print('next: give each ep<E>_pass<P>_items.json to ONE fresh judge together with judge/episode_<E>_facts_v2.txt (prompt in RUNBOOK.md), results to', os.path.join(out, 'results'))
    return 0


if __name__ == '__main__':
    sys.exit(main())
