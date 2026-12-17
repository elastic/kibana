#!/usr/bin/env python3
"""Summarizes experiment runs (data/runs/*/run.json) per model and variant, with permutation tests between variants.

Usage:
  tools/summarize.py                                   # everything under data/runs
  tools/summarize.py --scenario PB --model gpt6sol     # filter by scenario prefix / model label
  tools/summarize.py --runs-dir /path/to/data/runs

Run ids look like <scenario>-<variant>-<env>-<model>-pipeline-[n<size>-]r<NN>; the labels are read from each run.json, so they may contain "-".
Columns: n (completed runs), step time in seconds (median, mean, min-max; the two model calls without the fixed queue/polling overhead),
attacks found of 8, alerts included (share of the alerts that appear in at least one discovery), episode-3 split (the 32-alert two-host attack
returned as two discoveries) and episode-3 found, and the median time outside the graph (queue and polling overhead). For a conditional-refine variant use the MEAN: refine runs in only some runs.
Permutation tests are two-sided, 20,000 shuffles, NOT corrected for multiple comparisons.
"""
import argparse, collections, json, os, random, statistics as st, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def perm_p(a, b, n=20000, seed=7):
    if not a or not b:
        return float('nan')
    rnd = random.Random(seed)
    pool = list(a) + list(b)
    obs = abs(st.mean(b) - st.mean(a))
    hits = 0
    for _ in range(n):
        rnd.shuffle(pool)
        hits += abs(st.mean(pool[len(a):]) - st.mean(pool[:len(a)])) >= obs
    return hits / n


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--runs-dir', default=os.path.join(ROOT, 'data', 'runs'))
    ap.add_argument('--scenario')
    ap.add_argument('--model')
    ap.add_argument('--env')
    args = ap.parse_args()
    cells = collections.defaultdict(list)
    skipped = collections.Counter()
    for name in sorted(os.listdir(args.runs_dir)):
        f = os.path.join(args.runs_dir, name, 'run.json')
        if not os.path.exists(f):
            continue
        # scenario, variant, env and model come from run.json, not from the folder name, so labels may contain "-"
        r = json.load(open(f))
        scen, variant, env, model = (str(r.get(k) or '') for k in ('scenario', 'variant', 'env', 'model'))
        if not scen or not variant:
            continue
        if args.scenario and not scen.startswith(args.scenario):
            continue
        if args.model and model != args.model:
            continue
        if args.env and env != args.env:
            continue
        key = (scen, model, variant)
        if r.get('status') != 'completed':
            skipped[key] += 1
            continue
        q = r.get('quality') or {}
        cells[key].append({
            'step': (r.get('wallMsStep') or 0) / 1000,
            'outside': (r.get('overheadOutsideGraphMs') or 0) / 1000,
            'found': q.get('found'),
            'cov': (q.get('alertsReported') or 0) / q['alertsInScope'] if q.get('alertsInScope') else None,
            'ep3split': 1 if 3 in (q.get('splitEpisodes') or []) else 0,
            'ep3found': 1 if 3 in (q.get('foundEpisodes') or []) else 0,
        })
    if not cells:
        print('no completed runs found in', args.runs_dir)
        return 1
    print('| scenario | model | variant | n | step median s | step mean s | step min-max | found of 8 | alerts included | ep3 split | ep3 found | outside-graph median s | not completed |')
    print('|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for key in sorted(cells):
        d = cells[key]
        steps = [x['step'] for x in d]
        found = [x['found'] for x in d if x['found'] is not None]
        cov = [x['cov'] for x in d if x['cov'] is not None]
        print(f"| {key[0]} | {key[1]} | {key[2]} | {len(d)} | {st.median(steps):.1f} | {st.mean(steps):.1f} | {min(steps):.0f}-{max(steps):.0f} | "
              f"{st.mean(found):.2f} | {st.mean(cov):.2f} | {sum(x['ep3split'] for x in d)}/{len(d)} | {sum(x['ep3found'] for x in d)}/{len(d)} | {st.median(x['outside'] for x in d):.1f} | {skipped.get(key, 0)} |")
    print('\nPairwise permutation tests (two-sided, uncorrected), per scenario and model: step time, attacks found, alerts included')
    by = collections.defaultdict(dict)
    for (scen, model, variant), d in cells.items():
        by[(scen, model)][variant] = d
    for (scen, model), variants in sorted(by.items()):
        names = sorted(variants)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                da, db = variants[a], variants[b]
                p_step = perm_p([x['step'] for x in da], [x['step'] for x in db])
                p_found = perm_p([x['found'] for x in da if x['found'] is not None], [x['found'] for x in db if x['found'] is not None])
                p_cov = perm_p([x['cov'] for x in da if x['cov'] is not None], [x['cov'] for x in db if x['cov'] is not None])
                ds = st.mean([x['step'] for x in db]) - st.mean([x['step'] for x in da])
                print(f'- {scen} {model}: {a} (n={len(da)}) vs {b} (n={len(db)}): step mean diff {ds:+.1f}s p={p_step:.3f}; found p={p_found:.3f}; alerts included p={p_cov:.3f}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
