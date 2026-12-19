#!/usr/bin/env python3
"""Interleaved experiment runner for the AD generation timing findings (security-team#20887).

Runs the pilot workflow (tools/run_scenario.js, mode pipeline) repeatedly for two or more variants, ONE RUN AT A TIME, alternating which variant goes
first in every repetition. Interleaving matters: model endpoints show latency drift over time (one earlier batch looked 20% slower than a later one),
so variants must share the same time window.

Before every run the variant file read by the patch is written (default ~/.config/ad-timing/variant.json, or $AD_TIMING_VARIANT_FILE, which must be
the same path your Kibana process reads). At the end (also on Ctrl-C or a failed run) the file is reset to {"name": "baseline"}.

Usage:
  tools/run_experiment.py --variants base,shortids --repeats 10 --model-label gpt6sol
  tools/run_experiment.py --variants shortids,idslink --repeats 10 --pattern 'insights-alerts-l-ep3,insights-alerts-l-ep4' --size 100 --expect-alerts 48 --scenario PA
  tools/run_experiment.py --list            # print the variants
  tools/run_experiment.py ... --dry-run     # print the plan, make no request

Environment (never put credentials on the command line):
  KBN_URL, ES_USER, ES_PASSWORD (or KBN_API_KEY), CONNECTOR (connector id of the model under test), MODEL_LABEL (short label, or --model-label),
  ENV_LABEL (any label for your stack, default "peer"), WORKFLOW_ID_FILE and MANIFEST_FILE (optional, see RUNBOOK.md).
Runs already recorded in data/runs are skipped, so an interrupted experiment can be restarted with the same command.
Exit code: 0 when all runs completed, 2 when a run did not complete (the experiment stops there).
"""
import argparse, json, os, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RUNNER = os.path.join(ROOT, 'tools', 'run_scenario.js')
VARIANT_FILE = os.environ.get('AD_TIMING_VARIANT_FILE') or os.path.expanduser('~/.config/ad-timing/variant.json')

# name -> content of the variant file. Since kibana#311120 alert id aliases are on by default, so "shortids" is today's
# behavior on main (refine always on) and "base" is the old long-id behavior (the patch switch "longIds" turns the aliases off).
VARIANTS = {
    'base': {'name': 'base', 'longIds': True},
    'shortids': {'name': 'shortids'},
    'idsnorefine': {'name': 'idsnorefine', 'skipRefine': True},
    # refine only when two discoveries share a host.name or a process.parent.command_line (or no alert carries either field)
    'idslink': {'name': 'idslink', 'refineIfLinked': True},
    # first, host-only version of the rule (misses the Opus 5 two-host case); kept for comparison
    'idscond': {'name': 'idscond', 'refineIfFragmented': True},
    # overhead levers (claim nudge + faster polling) on top of skip refine; optional experiment
    'idsnorefine_fast': {'name': 'idsnorefine_fast', 'skipRefine': True, 'nudge': True, 'fastPoll': True},
}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--variants', help='comma separated variant names (see --list); order = who goes first in odd repetitions')
    ap.add_argument('--repeats', type=int, default=10, help='repetitions per variant (default 10)')
    ap.add_argument('--first', type=int, default=1, help='first repetition number (default 1)')
    ap.add_argument('--scenario', default='PB', help='scenario label that becomes part of the run id (default PB: 95 alerts)')
    ap.add_argument('--pattern', default='insights-alerts-l-*', help='alert selection (wildcard, or comma separated indices)')
    ap.add_argument('--size', type=int, default=95, help='alert size passed to the driver (default 95)')
    ap.add_argument('--expect-alerts', type=int, default=95, help='expected alert count (default 95); a wrong set is not recorded as completed')
    ap.add_argument('--model-label', default=os.environ.get('MODEL_LABEL', 'model'))
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()
    if args.list:
        for k, v in VARIANTS.items():
            print(f'{k:18} {json.dumps(v)}')
        return 0
    if not args.variants:
        ap.error('--variants is required')
    names = [v.strip() for v in args.variants.split(',') if v.strip()]
    for n in names:
        if n not in VARIANTS:
            ap.error(f'unknown variant {n}; use --list')
    env_label = os.environ.get('ENV_LABEL', 'peer')
    if not args.dry_run and not os.environ.get('CONNECTOR'):
        ap.error('set CONNECTOR (the connector id of the model under test)')
    env = {**os.environ, 'ENV_LABEL': env_label, 'MODEL_LABEL': args.model_label}
    size_tag = f'n{args.size}-' if args.size != 100 else ''
    results = []
    try:
        for rep in range(args.first, args.first + args.repeats):
            order = names if (rep - args.first) % 2 == 0 else list(reversed(names))
            for v in order:
                rid = f'{args.scenario}-{v}-{env_label}-{args.model_label}-pipeline-{size_tag}r{rep:02d}'
                run_json = os.path.join(ROOT, 'data', 'runs', rid, 'run.json')
                if os.path.exists(run_json):
                    print(f'skip {rid} (exists)')
                    continue
                print(f'{time.strftime("%H:%M:%S")} run {rid}  variant={json.dumps(VARIANTS[v])}', flush=True)
                if args.dry_run:
                    continue
                os.makedirs(os.path.dirname(VARIANT_FILE), exist_ok=True)
                with open(VARIANT_FILE, 'w') as fh:
                    json.dump(VARIANTS[v], fh)
                cmd = ['node', RUNNER, '--scenario', args.scenario, '--variant', v, '--mode', 'pipeline', '--pattern', args.pattern,
                       '--size', str(args.size), '--expect-alerts', str(args.expect_alerts), '--repeat', str(rep)]
                t0 = time.time()
                proc = subprocess.run(cmd, env=env, capture_output=True, text=True)
                try:
                    r = json.load(open(run_json))
                except Exception:
                    r = {}
                q = r.get('quality') or {}
                print(f'   rc={proc.returncode} status={r.get("status")} step={round((r.get("wallMsStep") or 0) / 1000, 1)}s found={q.get("found")} wall={round(time.time() - t0)}s', flush=True)
                results.append((rid, r.get('status')))
                if r.get('status') != 'completed':
                    print('STOP: the run did not complete; last driver output follows', file=sys.stderr)
                    print((proc.stdout or '')[-1500:], (proc.stderr or '')[-1500:], file=sys.stderr)
                    return 2
    finally:
        if not args.dry_run:
            with open(VARIANT_FILE, 'w') as fh:
                json.dump({'name': 'baseline'}, fh)
            print('variant file reset to baseline', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
